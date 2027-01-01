import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { documentFixture } from '../../hwp/tests/hwp-protection.spec.ts'
import { REAL_RHWP } from '../../hwp/tests/rhwp-helper.ts'
import { PrivacyShieldService, type PrivacyShieldConfig } from '../src/service.ts'
import type { PrivacyInspectParams, PrivacyInspectResponse, PrivacyWireFinding } from '../src/types.ts'

const phone = '010-0123-4567'
const entities = new Map([[phone, 'PHONE'], ['합성학생', 'PERSON'], ['합성비밀', 'SECRET'], ['합성주민', 'RRN'],
  ['합성계좌', 'ACCOUNT'], ['합성기밀', 'CONFIDENTIAL'], ['합성잠금', 'LOCKED']])
const disposers: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const dispose of disposers.splice(0)) await dispose()
})

function detector(params: PrivacyInspectParams): PrivacyInspectResponse {
  const findings: PrivacyWireFinding[] = []
  const mapping = []
  for (const { text, id } of params.segments) {
    const vocabulary = new Map(entities)
    if (id.startsWith('row:') || params.known_originals?.includes('행문맥')) vocabulary.set('행문맥', 'PERSON')
    if (id.startsWith('adjacent:') || params.known_originals?.includes('이웃문맥')) vocabulary.set('이웃문맥', 'PERSON')
    for (const [original, entity_type] of vocabulary) {
      for (let start = text.indexOf(original); start >= 0; start = text.indexOf(original, start + original.length)) {
        findings.push({ segment_id: id, start, end: start + original.length, entity_type,
          action: entity_type === 'LOCKED' ? 'block' : 'redact', confidence: 1, detector_id: 'synthetic' })
        mapping.push({ original, entity_type, token: `[MASK_${entity_type}]` })
      }
    }
  }
  return { decision: 'allow', block_category: null, segments: params.segments, mapping, findings,
    findings_summary: {}, warnings: {}, warn_types: ['synthetic'], raw_send_blocked: false,
    policy_version: '1', profile: 'moran-desktop', detector_versions: {}, offset_unit: 'utf16', elapsed_ms: 1 }
}

async function mount(config: PrivacyShieldConfig = {}) {
  const fixture = documentFixture()
  const ctx = new Context()
  ctx.provide('hwpKit', {
    extractProtectionSourceForHost: (...args: Parameters<typeof fixture.kit.extractProtectionSourceForHost>) =>
      fixture.kit.extractProtectionSourceForHost(...args),
    createProtectedCopyForHost: (...args: Parameters<typeof fixture.kit.createProtectedCopyForHost>) =>
      fixture.kit.createProtectedCopyForHost(...args),
  })
  const service = new PrivacyShieldService(ctx, { stateRoot: join(fixture.dir, 'privacy'), ...config })
  const gen = service[Service.init]()
  const first = await gen.next()
  disposers.push(async () => {
    if (!first.done) await first.value()
    await gen.return(undefined)
    await ctx.fiber.dispose()
  })
  fixture.services.set('privacyShield', service)
  const scan = () => service.scanHwpDocument({ sessionId: 's', path: fixture.path }, fixture.signal)
  const approve = (review: Awaited<ReturnType<typeof scan>>) => ({
    sessionId: 's', reviewId: review.reviewId, expectedSourceSha256: review.sourceSha256, outputPath: review.suggestedOutputPath,
  })
  return { ...fixture, service, scan, approve }
}

describe('HWP inspection and teacher approval', () => {
  it('protects ten structured modes and long Unicode input, preserving protocol keys and armor', async () => {
    const { service, path, signal } = await mount()
    const inspect = vi.spyOn(service, 'inspectText').mockImplementation(async params => detector(params))
    const nonce = '1234567890'
    const fenceOpen = `⟦UNTRUSTED:${nonce}⟧`
    const fenceClose = `⟦/UNTRUSTED:${nonce}⟧`
    const data = { source: phone + '.hwpx', sha256: phone, schemaVersion: '1.0', row: 3, col: 4, flag: true,
      pages: [{ text: '😀'.repeat(15_997) + phone }], fields: [{ selector: '합성학생[3]', value: phone }],
      armor: { nonce, fenceOpen, fenceClose, armoredText: fenceOpen + phone + fenceClose },
      tables: [{ cells: [{ text: phone }] }], title: phone, [phone]: '합성학생' }
    for (const mode of ['text', 'tables', 'fields', 'info', 'structure', 'armor', 'security', 'search', 'charts', 'digest']) {
      const result = await service.protectHwpInspection({ mode, sourcePath: path, data }, signal)
      expect(result.data).toMatchObject({ sha256: phone, row: 3, col: 4, flag: true, [phone]: '[MASK_PERSON]',
        fields: [{ selector: '[MASK_PERSON][3]', value: '[MASK_PHONE]' }], source: '[MASK_PHONE].hwpx',
        armor: { fenceOpen, fenceClose, nonce, armoredText: fenceOpen + '[MASK_PHONE]' + fenceClose } })
      expect(JSON.stringify(result.data.pages)).not.toContain(phone)
    }
    expect(inspect.mock.calls.every(([p, opts]) => opts?.priority === 'hwp' && p.segments.length <= 380
      && p.segments.reduce((sum, item) => sum + Array.from(item.text).length, 0) <= 16_000)).toBe(true)
    inspect.mockImplementationOnce(async params => ({ ...detector(params), decision: 'block' }))
    await expect(service.protectHwpInspection({ mode: 'text', sourcePath: path, data }, signal)).rejects.toMatchObject({ code: 'PRIVACY_BLOCKED' })
    inspect.mockRejectedValueOnce(new Error('offline'))
    await expect(service.protectHwpInspection({ mode: 'text', sourcePath: path, data }, signal)).rejects.toMatchObject({ code: 'PRIVACY_BLOCKED' })
    await service.updateSettings({ enabled: false })
    expect((await service.protectHwpInspection({ mode: 'text', sourcePath: path, data }, signal)).data).toBe(data)
  })

  it('connects row and adjacent context across chunks, folds locked previews, binds, cancels and expires approvals', async () => {
    const { service, kit, scan, approve, path, signal } = await mount({ hwpReviewTtlMs: 150 })
    const inspect = vi.spyOn(service, 'inspectText').mockImplementation(async params => detector(params))
    const rows = ['이름', '행문맥'].map((text, col) => ({ kind: 'cell' as const, id: 'cell' + String(col),
      text, table: 0, row: 1, col, multiLine: false, rowSpan: 1, colSpan: 1 }))
    const units = Array.from({ length: 401 }, (_, i) => {
      const text = i === 0 ? '행문맥' : i === 1 ? '이웃문맥' : i === 400 ? [...entities.keys()].join(' ') : '본문'
      return { kind: 'paragraph' as const, page: 0, line: i, id: 'p' + String(i), text, editableText: text }
    })
    const extract = vi.spyOn(kit, 'extractProtectionSourceForHost').mockResolvedValue({
      sourcePath: path, sourceSha256: 'a'.repeat(64), sourceVersion: '1', readOnly: false, pageCount: 1, format: 'hwpx',
      units: [...units, ...rows], coverage: { level: 'partial', inspectedAreas: ['tables'], uninspectedAreas: ['images'] },
    })
    const review = await scan()
    expect(review.findings.filter(f => f.mandatory)).toHaveLength(5)
    expect(review.findings.some(f => f.location.kind === 'cell')).toBe(true)
    expect(review.findings.some(f => f.location.kind === 'paragraph' && f.location.line === 0)).toBe(true)
    expect(inspect.mock.calls.some(([p]) => p.known_originals?.includes('행문맥') && p.issued?.some(m => m.original === '행문맥'))).toBe(true)
    for (const original of [...entities.keys()].slice(2)) expect(JSON.stringify(review)).not.toContain(original)
    const apply = (excludeFindingIds: string[]) => service.applyHwpCopyMask({ ...approve(review), excludeFindingIds }, signal)
    for (const locked of review.findings.filter(f => f.mandatory)) await expect(apply([locked.id])).rejects.toThrow()
    await expect(apply(['unknown'])).rejects.toThrow()
    service.cancelHwpReview(review.reviewId)
    await expect(apply([])).rejects.toThrow()
    await service.updateSettings({ preset: 'strict' })
    const strict = await scan()
    expect(strict.findings.every(f => f.mandatory && f.previewHidden === true && f.contextPreview === '')).toBe(true)
    expect(JSON.stringify(strict)).not.toContain('[숨김]')
    await expect(service.applyHwpCopyMask({ ...approve(strict), excludeFindingIds: [strict.findings[0]!.id] }, signal)).rejects.toThrow()
    await new Promise(resolveTimer => setTimeout(resolveTimer, 165))
    await expect(service.applyHwpCopyMask(approve(strict), signal)).rejects.toThrow()
    expect(extract).toHaveBeenCalledTimes(2)
  })

  it.skipIf(!REAL_RHWP)('round-trips a reviewed document with no argv plaintext or changes to original bytes', async () => {
    const { service, kit, scan, approve, path, signal, execute } = await mount()
    vi.spyOn(service, 'inspectText').mockImplementation(async params => detector(params))
    const calls = vi.spyOn(kit.queue, 'execRhwp')
    const before = readFileSync(path)
    for (const mode of ['text', 'armor', 'info', 'structure', 'fields', 'tables', 'security']) {
      const result = await execute(mode)
      expect(JSON.stringify(result)).not.toContain(phone)
    }
    const review = await scan()
    expect(review.suggestedOutputPath).toMatch(/_가림\.hwpx$/u)
    expect(new Set(review.findings.map(f => f.location.kind))).toEqual(new Set(['paragraph', 'field', 'cell']))
    const req = approve(review)
    await expect(service.applyHwpCopyMask({ ...req, excludeFindingIds: ['bad'] }, signal)).rejects.toThrow()
    const copied = await service.applyHwpCopyMask(req, signal)
    expect(copied.sourceSha256).toBe(review.sourceSha256)
    expect(copied.maskedCount).toBe(review.findings.length)
    expect(readFileSync(path).equals(before)).toBe(true)
    const staged = await kit.runner.extractProtectionSource(copied.outputPath)
    expect(staged.sourceSha256).toBe(copied.outputSha256)
    expect(JSON.stringify(staged.units)).not.toContain(phone)
    for (const kind of ['field', 'cell', 'paragraph']) expect(staged.units.some(u => u.kind === kind && u.text.includes('[MASK_PHONE]'))).toBe(true)
    expect(JSON.stringify(calls.mock.calls.map(call => call[1]))).not.toContain(phone)
    await expect(service.applyHwpCopyMask({ ...req, outputPath: path + '.new.hwpx' }, signal)).rejects.toThrow()
  }, 120_000)

  it.skipIf(!REAL_RHWP)('rejects existing files, links, changed sources and residual detections before publication', async () => {
    const { service, kit, scan, approve, path, dir, signal } = await mount()
    const inspect = vi.spyOn(service, 'inspectText').mockImplementation(async params => detector(params))
    const existing = join(dir, 'existing.hwpx')
    writeFileSync(existing, 'keep')
    const targets = [existing, path]
    if (process.platform !== 'win32') {
      symlinkSync(existing, existing + '.hwpx')
      targets.push(existing + '.hwpx')
    }
    for (const outputPath of targets) {
      await expect(service.applyHwpCopyMask({ ...approve(await scan()), outputPath }, signal)).rejects.toThrow()
    }
    expect(readFileSync(existing, 'utf8')).toBe('keep')
    const bad = approve(await scan())
    await expect(service.applyHwpCopyMask({ ...bad, expectedSourceSha256: 'b'.repeat(64) }, signal)).rejects.toThrow()
    await expect(service.applyHwpCopyMask(bad, signal)).rejects.toThrow()
    const review = approve(await scan())
    const verify = vi.spyOn(kit, 'createProtectedCopyForHost')
    inspect.mockImplementation(async params => ({ ...detector(params), findings_summary: { SECRET: 1 } }))
    await expect(service.applyHwpCopyMask(review, signal)).rejects.toThrow()
    expect(verify).toHaveBeenCalledTimes(1)
    expect(existsSync(review.outputPath)).toBe(false)
    inspect.mockImplementation(async params => detector(params))
    const stale = approve(await scan())
    writeFileSync(path, 'changed')
    await expect(service.applyHwpCopyMask(stale, signal)).rejects.toThrow()
    expect(existsSync(stale.outputPath)).toBe(false)
  }, 120_000)

  it('delivers >500 known/issued hints in waves and slices contextPreview at post-mask coordinates without hardcoded Korean labels', async () => {
    const { service, kit, scan } = await mount()
    const uniqueNames = Array.from({ length: 550 }, (_, i) => `엔티티${String(i).padStart(4, '0')}`)
    const inspect = vi.spyOn(service, 'inspectText').mockImplementation(async (params) => {
      const findings: PrivacyWireFinding[] = []
      const mapping = []
      for (const { id, text } of params.segments) {
        const matches = text.matchAll(/엔티티\d{4}|아주긴합성개인정보식별문자열[A-Z]{20}|뒤쪽이름/gu)
        for (const m of matches) {
          const orig = m[0]
          const entity_type = orig === '뒤쪽이름' ? 'PERSON' : 'ORG'
          findings.push({ segment_id: id, start: m.index, end: m.index + orig.length, entity_type,
            action: 'redact', confidence: 1, detector_id: 'synthetic' })
          mapping.push({ original: orig, entity_type, token: orig === '뒤쪽이름' ? '[P]' : '[X]' })
        }
      }
      return { decision: 'allow', block_category: null, segments: params.segments, mapping, findings,
        findings_summary: {}, warnings: {}, warn_types: [], raw_send_blocked: false,
        policy_version: '1', profile: 'moran-desktop', detector_versions: {}, offset_unit: 'utf16', elapsed_ms: 1 }
    })
    const longShrinkingLine = `${'아주긴합성개인정보식별문자열ABCDEFGHIJKLMNOPQRST '.repeat(4)}사이텍스트 뒤쪽이름 끝`
    const units = [
      ...uniqueNames.map((name, i) => ({
        kind: 'paragraph' as const, page: 0, line: i, id: `u${String(i)}`, text: name, editableText: name,
      })),
      { kind: 'paragraph' as const, page: 1, line: 0, id: 'shrink', text: longShrinkingLine, editableText: longShrinkingLine },
    ]
    vi.spyOn(kit, 'extractProtectionSourceForHost').mockResolvedValue({
      sourcePath: '/tmp/synthetic.hwpx', sourceSha256: 'c'.repeat(64), sourceVersion: '1', readOnly: false,
      pageCount: 2, format: 'hwpx', units,
      coverage: { level: 'partial', inspectedAreas: ['body_paragraphs'], uninspectedAreas: ['images'] },
    })
    const review = await scan()
    const allKnownPassed = new Set(inspect.mock.calls.flatMap(([p]) => p.known_originals ?? []))
    expect(allKnownPassed.has('엔티티0549')).toBe(true)
    expect(inspect.mock.calls.every(([p]) => (p.known_originals?.length ?? 0) <= 500 && (p.issued?.length ?? 0) <= 500)).toBe(true)
    const tailFinding = review.findings.find(f => f.replacement === '[P]')
    expect(tailFinding?.contextPreview).toContain('[P]')
    expect(JSON.stringify(review)).not.toContain('[숨김]')
  })

  it('fails closed in protectHwpInspection when a known original survives pass 2', async () => {
    const { service, path, signal } = await mount()
    vi.spyOn(service, 'inspectText').mockImplementation(async (params) => {
      const findings: PrivacyWireFinding[] = []
      const mapping = []
      for (const seg of params.segments) {
        if (seg.id === 'value:0') {
          findings.push({ segment_id: seg.id, start: 0, end: '합성학생'.length, entity_type: 'PERSON',
            action: 'redact', confidence: 1, detector_id: 'synthetic' })
          mapping.push({ original: '합성학생', entity_type: 'PERSON', token: '[MASK_PERSON]' })
        }
      }
      return { decision: 'allow', block_category: null, segments: params.segments, mapping, findings,
        findings_summary: {}, warnings: {}, warn_types: [], raw_send_blocked: false,
        policy_version: '1', profile: 'moran-desktop', detector_versions: {}, offset_unit: 'utf16', elapsed_ms: 1 }
    })
    await expect(service.protectHwpInspection({
      mode: 'text',
      sourcePath: path,
      data: { first: '합성학생', leaked: '설명 합성학생 그대로' },
    }, signal)).rejects.toMatchObject({ code: 'PRIVACY_BLOCKED' })
  })

  it('rejects unapproved newly detected residual findings in strict and standard copy verification', async () => {
    for (const preset of ['strict', 'standard'] as const) {
      const { service, kit, scan, approve, dir, path, signal } = await mount()
      await service.updateSettings({ preset })
      const sourceText = 'Alice and other'
      const outPath = join(dir, `residual-${preset}.hwpx`)
      let calls = 0
      vi.spyOn(kit, 'extractProtectionSourceForHost').mockResolvedValue({
        sourcePath: path, sourceSha256: 'd'.repeat(64), sourceVersion: '1', readOnly: false,
        pageCount: 1, format: 'hwpx',
        units: [{ kind: 'cell', id: 'cell:0', table: 0, row: 0, col: 0, rowSpan: 1, colSpan: 1, text: sourceText, multiLine: false }],
        coverage: { level: 'partial', inspectedAreas: ['tables'], uninspectedAreas: [] },
      })
      vi.spyOn(kit, 'createProtectedCopyForHost').mockImplementation(async (_req, verify) => {
        const staged: Awaited<ReturnType<typeof kit.extractProtectionSourceForHost>> = {
          sourcePath: outPath, sourceSha256: 'e'.repeat(64), sourceVersion: '1', readOnly: false,
          pageCount: 1, format: 'hwpx',
          units: [{ kind: 'cell', id: 'cell:0', table: 0, row: 0, col: 0, rowSpan: 1, colSpan: 1, text: '[MASK_PERSON] and other', multiLine: false }],
          coverage: { level: 'partial', inspectedAreas: ['tables'], uninspectedAreas: [] },
        }
        await verify(staged)
        return { outputPath: outPath, outputSha256: 'e'.repeat(64), sourceSha256: 'd'.repeat(64), bytes: 12 }
      })
      vi.spyOn(service, 'inspectText').mockImplementation(async (params) => {
        calls++
        const findings: PrivacyWireFinding[] = []
        const mapping = []
        for (const seg of params.segments) {
          const target = calls === 1 ? 'Alice' : 'other'
          const idx = seg.text.indexOf(target)
          if (idx >= 0) {
            findings.push({ segment_id: seg.id, start: idx, end: idx + target.length, entity_type: 'PERSON',
              action: 'redact', confidence: 1, detector_id: 'synthetic' })
            mapping.push({ original: target, entity_type: 'PERSON', token: '[MASK_PERSON]' })
          }
        }
        return { decision: 'allow', block_category: null, segments: params.segments, mapping, findings,
          findings_summary: {}, warnings: {}, warn_types: [], raw_send_blocked: false,
          policy_version: '1', profile: 'moran-desktop', detector_versions: {}, offset_unit: 'utf16', elapsed_ms: 1 }
      })
      const review = await scan()
      await expect(service.applyHwpCopyMask({ ...approve(review), outputPath: outPath }, signal)).rejects.toMatchObject({
        code: 'privacyShield/failed',
        details: { code: 'PRIVACY_BLOCKED' },
      })
      expect(existsSync(outPath)).toBe(false)
    }
  })

  it.skipIf(!REAL_RHWP)('stages inline field edits in phase 1 before paragraph text replacements in phase 2', async () => {
    const { service, kit, scan, approve, path, signal } = await mount()
    // Target both an inline field ("새봄초등학교") and another PII token ("제2026-18호") on the same paragraph line.
    vi.spyOn(service, 'inspectText').mockImplementation(async (params) => {
      const findings: PrivacyWireFinding[] = []
      const mapping = []
      for (const { id, text } of params.segments) {
        for (const [orig, type, token] of [
          ['새봄초등학교', 'SCHOOL', '[MASK_SCHOOL]'],
          ['과학환경부', 'ORG', '[MASK_ORG]'],
        ] as const) {
          for (let at = text.indexOf(orig); at >= 0; at = text.indexOf(orig, at + orig.length)) {
            findings.push({ segment_id: id, start: at, end: at + orig.length, entity_type: type,
              action: 'redact', confidence: 1, detector_id: 'synthetic' })
            mapping.push({ original: orig, entity_type: type, token })
          }
        }
      }
      return { decision: 'allow', block_category: null, segments: params.segments, mapping, findings,
        findings_summary: {}, warnings: {}, warn_types: [], raw_send_blocked: false,
        policy_version: '1', profile: 'moran-desktop', detector_versions: {}, offset_unit: 'utf16', elapsed_ms: 1 }
    })
    const before = readFileSync(path)
    const review = await scan()
    const copied = await service.applyHwpCopyMask(approve(review), signal)
    expect(readFileSync(path).equals(before)).toBe(true)
    const staged = await kit.runner.extractProtectionSource(copied.outputPath)
    const joined = JSON.stringify(staged.units)
    expect(joined).not.toContain('새봄초등학교')
    expect(joined).not.toContain('과학환경부')
    expect(joined).toContain('[MASK_SCHOOL]')
    expect(joined).toContain('[MASK_ORG]')

    // Excluding a separate paragraph containing the same school substring ("새봄초등학교장") must leave it untouched.
    const review2 = await scan()
    const excludedPara = review2.findings.filter(f => f.location.kind === 'paragraph' && f.location.line >= 4).map(f => f.id)
    expect(excludedPara.length).toBeGreaterThan(0)
    const copied2 = await service.applyHwpCopyMask({
      ...approve(review2),
      outputPath: join(review2.suggestedOutputPath.replace(/_가림\.hwpx$/u, '_partial.hwpx')),
      excludeFindingIds: excludedPara,
    }, signal)
    const staged2 = await kit.runner.extractProtectionSource(copied2.outputPath)
    expect(staged2.units.some(u => u.kind === 'field' && u.text === '[MASK_SCHOOL]')).toBe(true)
    expect(staged2.units.some(u => u.kind === 'paragraph' && u.text.includes('새봄초등학교장'))).toBe(true)

    // When a paragraph contains a replaced inline field AND two identical tokens ("KEY"),
    // excluding the first occurrence must mask ONLY the second occurrence by exact character alignment.
    const dupDir = join(path, '..')
    const dupKeyPath = join(dupDir, 'inline-dup-key.hwpx')
    await kit.runner.planEdit(path, dupKeyPath, {
      backupOriginal: false,
      steps: [{ action: 'fill_fields', data: { 호수: 'LEFT KEY | RIGHT KEY' } }],
    })
    vi.spyOn(service, 'inspectText').mockImplementation(async (params) => {
      const findings: PrivacyWireFinding[] = []
      const mapping = []
      for (const { id, text } of params.segments) {
        for (const [orig, type, token] of [
          ['새봄초등학교', 'SCHOOL', '[MASK_SCHOOL]'],
          ['KEY', 'ORG', '[MASK_KEY]'],
        ] as const) {
          for (let at = text.indexOf(orig); at >= 0; at = text.indexOf(orig, at + orig.length)) {
            findings.push({ segment_id: id, start: at, end: at + orig.length, entity_type: type,
              action: 'redact', confidence: 1, detector_id: 'synthetic' })
            mapping.push({ original: orig, entity_type: type, token })
          }
        }
      }
      return { decision: 'allow', block_category: null, segments: params.segments, mapping, findings,
        findings_summary: {}, warnings: {}, warn_types: [], raw_send_blocked: false,
        policy_version: '1', profile: 'moran-desktop', detector_versions: {}, offset_unit: 'utf16', elapsed_ms: 1 }
    })
    const dupReview = await service.scanHwpDocument({ sessionId: 's', path: dupKeyPath }, signal)
    const paraKeyFindings = dupReview.findings.filter(f => f.location.kind === 'paragraph' && f.replacement === '[MASK_KEY]')
    const fieldKeyFindings = dupReview.findings.filter(f => f.location.kind === 'field' && f.replacement === '[MASK_KEY]')
    expect(paraKeyFindings).toHaveLength(2)
    // Exclude the FIRST KEY in both field and paragraph so ONLY the SECOND KEY ("RIGHT KEY") is masked!
    const firstParaKey = paraKeyFindings[0]
    expect(firstParaKey).toBeDefined()
    const excludeFirstKey = [
      ...(firstParaKey ? [firstParaKey.id] : []),
      ...(fieldKeyFindings[0] ? [fieldKeyFindings[0].id] : []),
    ]
    const dupCopied = await service.applyHwpCopyMask({
      sessionId: 's',
      reviewId: dupReview.reviewId,
      expectedSourceSha256: dupReview.sourceSha256,
      outputPath: join(dupDir, 'inline-dup-key_masked.hwpx'),
      excludeFindingIds: excludeFirstKey,
    }, signal)
    const dupStaged = await kit.runner.extractProtectionSource(dupCopied.outputPath)
    const targetPara = dupStaged.units.find(u => u.kind === 'paragraph' && u.text.includes('LEFT KEY'))
    expect(targetPara?.text).toContain('LEFT KEY | RIGHT [MASK_KEY]')
    expect(targetPara?.text).toContain('[MASK_SCHOOL]')

    // Approving ALL disjoint spans (BOTH KEYs in both field and paragraph) must succeed cleanly.
    const allKeyReview = await service.scanHwpDocument({ sessionId: 's', path: dupKeyPath }, signal)
    const allKeyCopied = await service.applyHwpCopyMask({
      sessionId: 's',
      reviewId: allKeyReview.reviewId,
      expectedSourceSha256: allKeyReview.sourceSha256,
      outputPath: join(dupDir, 'inline-dup-key_all.hwpx'),
    }, signal)
    const allKeyStaged = await kit.runner.extractProtectionSource(allKeyCopied.outputPath)
    const allKeyPara = allKeyStaged.units.find(u => u.kind === 'paragraph' && u.text.includes('LEFT [MASK_KEY]'))
    expect(allKeyPara?.text).toContain('LEFT [MASK_KEY] | RIGHT [MASK_KEY]')
    expect(allKeyPara?.text).toContain('[MASK_SCHOOL]')

    // Conflicting selection (excluding the first KEY on the field while approving BOTH KEYs on the paragraph) must fail closed.
    const conflictReview = await service.scanHwpDocument({ sessionId: 's', path: dupKeyPath }, signal)
    const conflictFieldKey = conflictReview.findings.find(f => f.location.kind === 'field' && f.replacement === '[MASK_KEY]')
    expect(conflictFieldKey).toBeDefined()
    const conflictOut = join(dupDir, 'inline-dup-key_conflict.hwpx')
    await expect(service.applyHwpCopyMask({
      sessionId: 's',
      reviewId: conflictReview.reviewId,
      expectedSourceSha256: conflictReview.sourceSha256,
      outputPath: conflictOut,
      excludeFindingIds: conflictFieldKey ? [conflictFieldKey.id] : [],
    }, signal)).rejects.toThrow()
    expect(existsSync(conflictOut)).toBe(false)
  }, 120_000)
})

const alias = resolve(import.meta.dirname, '../../../../../alias')
const binary = process.env.MORAN_PRIVACY_ENGINE_BIN ?? join(alias, 'crates/target/release/moran-privacy-engine')
const ort = process.env.ORT_DYLIB_PATH ?? join(alias, 'apps/pii-worker/.venv/lib/python3.12/site-packages/onnxruntime/capi/libonnxruntime.1.31.1.dylib')
const model = process.env.MORAN_PRIVACY_MODEL_DIR ?? join(alias, 'apps/pii-worker/models/kestrel-edu-ner-v1.2-int8')
it.skipIf(!REAL_RHWP || ![binary, ort, model].every(item => existsSync(item)))('runs real rhwp, Rust and Kestrel end to end', async () => {
  const { dir, service, path, kit, signal } = await mount({
    supervisorOptions: { defaultTimeoutMs: 90_000, resolveBinaryOptions: () => ({ overrideBinaryPath: binary, overrideOrtPath: ort }) },
    modelOptions: { getCustomModelDir: () => model },
  })
  // Core ML needs writable per-user caches and a private compilation directory on sandboxed macOS.
  if (process.platform === 'darwin') {
    mkdirSync(join(dir, 'Library/Caches'), { recursive: true })
    mkdirSync(join(dir, 'tmp'))
    vi.stubEnv('HOME', dir)
    vi.stubEnv('CFFIXED_USER_HOME', dir)
    vi.stubEnv('TMPDIR', join(dir, 'tmp'))
    disposers.push(async () => { vi.unstubAllEnvs() })
  }
  const data = await kit.runner.inspect(path, 'text')
  const result = await service.protectHwpInspection({ mode: 'text', data, sourcePath: path }, signal)
  expect(service.snapshot().engine.modelLoaded).toBe(true)
  expect(JSON.stringify(data)).toContain(phone)
  expect(JSON.stringify(result.data)).not.toContain(phone)
}, 120_000)
