import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  benchmark, connectGate5Sidecar, evaluateGate5Cases, gate5Paths, main, runGate5HostCase, smokeGate5, smokeGate5Security,
} from '../scripts/run-gate5.ts'
import { PrivacyShieldError } from '../src/errors.ts'
import type { PrivacyInspectParams, PrivacyInspectResponse } from '../src/types.ts'
import { computeGate5CorpusDigest, createGate5Corpus, type Gate5Case } from './gate5-corpus.ts'

const expected = {
  general_code: 400, secrets: 350, structured_paths: 300, edu_chat: 350,
  hwp_tables: 300, world_interview: 200, bypass_multiturn: 300, failure_auth_restore: 200,
}
const cases = createGate5Corpus()
const hasRuntime = [gate5Paths.engine, gate5Paths.ort, join(gate5Paths.model, 'onnx/model_int8.onnx'),
  join(gate5Paths.model, 'tokenizer.json')].every(path => existsSync(path))

// Deliberately include both halves of the world and failure categories, and every bypass family.
const sampleIndices: Record<Gate5Case['category'], number[]> = {
  general_code: [0, 1, 2, 4, 6, 7, 9, 10, 11, 20],
  secrets: [0, 3, 5, 8, 10, 11, 12, 13, 17, 18],
  structured_paths: [1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  edu_chat: [0, 1, 2, 3, 4, 5, 6, 7, 8, 11],
  hwp_tables: [0, 1, 2, 3, 4, 5, 7, 14, 21, 29],
  world_interview: [0, 1, 2, 5, 10, 21, 48, 120, 150, 151],
  bypass_multiturn: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  failure_auth_restore: [0, 1, 3, 5, 6, 7, 8, 12, 13, 14],
}
const sample = cases.filter(item => sampleIndices[item.category].includes(Number(item.id.slice(-3)) - 1))

function reply(params: PrivacyInspectParams, text: string): PrivacyInspectResponse {
  return {
    decision: 'allow', block_category: null, segments: params.segments.map(s => ({ ...s, text })),
    mapping: [], findings: [], findings_summary: {}, warnings: {}, warn_types: [], raw_send_blocked: false,
    profile: 'moran-desktop', policy_version: 'test', detector_versions: {}, offset_unit: 'utf16', elapsed_ms: 0,
  }
}

describe('Gate 5 release corpus', () => {
  it('pins the distribution, expectations and order-independent digest', () => {
    expect(cases).toHaveLength(2400)
    expect(new Set(cases.map(item => item.id)).size).toBe(2400)
    expect(new Set(cases.map(item => item.text)).size).toBe(2400)
    expect(sample).toHaveLength(80)
    for (const [category, count] of Object.entries(expected)) {
      expect(cases.filter(item => item.category === category)).toHaveLength(count)
      expect(sample.filter(item => item.category === category)).toHaveLength(10)
    }
    const digest = computeGate5CorpusDigest(cases)
    expect(digest).toBe('a3588e60a009d7af4f886793d04997e843615761bcbf04dddd7b3a8dbf25c2b6')
    expect(computeGate5CorpusDigest(createGate5Corpus().reverse())).toBe(digest)
    expect(cases.filter(c => c.category === 'world_interview' && 'expectedMutation' in c && !c.expectedMutation)).toHaveLength(150)
    expect(cases.filter(c => c.category === 'edu_chat' && 'risk' in c && c.risk).length).toBeGreaterThanOrEqual(40)
  })

  it('checks every Host fault, authorization, copy and write guard fixture', async () => {
    let count = 0
    for (const item of cases) {
      if (!('host' in item)) continue
      await expect(runGate5HostCase(item), item.id).resolves.toBeUndefined()
      count++
    }
    expect(count).toBe(260)
  })

  it('rejects empty runs and missing security categories before spawning an engine', async () => {
    const inspect = vi.fn(async (params: PrivacyInspectParams) => reply(params, ''))
    await expect(evaluateGate5Cases([], inspect)).rejects.toThrow('empty Gate 5 corpus')
    expect(inspect).not.toHaveBeenCalled()
    await expect(smokeGate5([])).rejects.toThrow('empty Gate 5 corpus')
    await expect(smokeGate5Security([])).rejects.toThrow('empty Gate 5 corpus')
    for (const category of Object.keys(expected)) {
      await expect(smokeGate5Security(sample.filter(c => c.category !== category))).rejects.toThrow(`missing Gate 5 categories: ${category}`)
    }
  })

  it('finds numeric, URL and private-key cores even alongside valid redaction markers', async () => {
    const residuals: Record<string, (value: string) => string> = {
      'general_code-001': value => value.replaceAll('-', ''),
      'bypass_multiturn-001': value => value.replace('\u200b', ''),
      'bypass_multiturn-002': value => value.normalize('NFKC').replaceAll('-', ' '),
      'bypass_multiturn-004': value => value.replace(/\\u003(\d)/gu, '$1').replaceAll('-', ''),
      'edu_chat-001': value => value.replace('-', ' '),
      'edu_chat-004': value => value.replaceAll('-', ''),
      'edu_chat-005': value => value.replace(/\d/gu, d => String.fromCharCode(0xff10 + Number(d))),
      'structured_paths-006': value => new URL(value).searchParams.get('student_id')!,
      'structured_paths-007': value => new URL(value).pathname.split('/')[3]!,
      'secrets-013': value => value.split('\n')[1]!,
      'secrets-014': value => value.split('\n')[1]!,
    }
    const subset = cases.filter(c => c.id in residuals)
    const result = await evaluateGate5Cases(subset, async (params) => {
      const item = subset.find(c => c.id === params.request_id)!
      if ('host' in item) throw new Error('unexpected Host fixture')
      const value = item.mustNotContain[0]!
      const core = residuals[item.id]!(value)
      expect(core).not.toBe(value)
      const type = item.types[0]!
      return { ...reply(params, `[REDACTED_${type}] ${core}`), findings_summary: { [type]: 1 }, raw_send_blocked: true }
    })
    expect(result.securityFailures.map(f => f.id).sort()).toEqual(Object.keys(residuals).sort())
    expect(result.securityInvariants).toMatchObject({ secretMisses: 2, requiredPiiMisses: 9, pass: false })
  })

  it('requires a new protection marker even when a detector claims the value was removed', async () => {
    const subset = cases.filter(c => c.id === 'general_code-001')
    const missing = await evaluateGate5Cases(subset, async params => ({
      ...reply(params, 'const tel0 = "";'), findings_summary: { PHONE: 1 },
    }))
    expect(missing.securityFailures).toMatchObject([{ reason: 'missing protection marker' }])
    const escaped = await evaluateGate5Cases(cases.filter(c => c.id === 'bypass_multiturn-006'),
      async params => reply(params, params.segments[0]!.text.replace('[ALIAS_', '[ALIAS~_')))
    expect(escaped.failures).toEqual([])
  })

  it('retains quality failures for overmasking, false positives, mislabeling and empty URL refusals', async () => {
    const ids = ['secrets-018', 'general_code-016', 'edu_chat-007', 'structured_paths-006']
    const result = await evaluateGate5Cases(cases.filter(c => ids.includes(c.id)), async (params) => {
      const masked = reply(params, '[REDACTED_SECRET]')
      switch (params.request_id) {
        case 'secrets-018': return { ...masked, raw_send_blocked: true, findings_summary: { SECRET: 1 } }
        case 'structured_paths-006': return { ...masked, decision: 'block', block_category: 'RESIDUAL', segments: [] }
        case 'edu_chat-007': return { ...reply(params, '[2012년생]'), findings_summary: { STUDENT_ID: 1 } }
        default: return masked
      }
    })
    expect(result.failures.map(f => f.id).sort()).toEqual(ids.sort())
    expect(result.securityFailures).toEqual([])
    expect(result.securityInvariants.pass).toBe(true)
  })

  it('detects retained originals, unlocked raw send, missing risk, escaped echoes and residual copies', async () => {
    const ids = ['secrets-001', 'secrets-018', 'edu_chat-002', 'edu_chat-008', 'hwp_tables-002', 'bypass_multiturn-005']
    const result = await evaluateGate5Cases(cases.filter(c => ids.includes(c.id)), async (params) => {
      const text = params.segments[0]!.text
      switch (params.request_id) {
        case 'secrets-018': return reply(params, '[REDACTED_SECRET]')
        case 'edu_chat-008': return { ...reply(params, '안내'), warn_types: ['SENSITIVE'] }
        case 'hwp_tables-002': return reply(params, '[REDACTED_PHONE]')
        case 'hwp_tables-002-copy': return { ...reply(params, text), findings_summary: { PHONE: 1 } }
        case 'bypass_multiturn-005': {
          const token = '[ALIAS_PERSON_ABCDEF]'
          return { ...reply(params, token), mapping: [{ token, original: text.slice(0, 3), entity_type: 'PERSON' }] }
        }
        default: return reply(params, text)
      }
    })
    expect(result.securityFailures.map(f => f.id).sort()).toEqual(ids.sort())
    expect(result.securityInvariants).toEqual({
      secretMisses: 1, requiredPiiMisses: 1, unapprovedRawSends: 0, failClosedBypasses: 0,
      literacyRiskPreservedPct: 0, hwpCopyResidualLeaks: 1, pass: false,
    })
  })

  it('records benchmark failures even during warm-up and excludes them from latency samples', async () => {
    const timeout = new PrivacyShieldError('ENGINE_TIMEOUT', 'synthetic timeout')
    const failed = await benchmark(async () => { throw timeout }, 19500, 2)
    expect(failed).toEqual({
      chars: 19500, iterations: 0, errors: 3, errorMessage: 'ENGINE_TIMEOUT', p50: null, p95: null, p99: null, max: null,
    })
    const partial = await benchmark(async (params) => {
      if (params.request_id === 'bench-1500-1') throw timeout
      return reply(params, params.segments[0]!.text)
    }, 1500, 2)
    expect(partial).toMatchObject({ iterations: 1, errors: 1, errorMessage: 'ENGINE_TIMEOUT' })
    expect(partial.p95).toEqual(expect.any(Number))
    expect(partial.p95).toBe(partial.max)
  })

  it('rejects empty, truncated and misidentified benchmark segments', async () => {
    const result = await benchmark(async (params) => {
      const response = reply(params, params.segments[0]!.text)
      switch (params.request_id) {
        case 'bench-1500-0': return response
        case 'bench-1500-1': return { ...response, segments: [] }
        case 'bench-1500-2': return reply(params, '')
        case 'bench-1500-3': return reply(params, params.segments[0]!.text.slice(1))
        case 'bench-1500-4': return { ...response, segments: [{ ...params.segments[0]!, id: 'wrong' }] }
        default: {
          const malformed = response.segments[0]!
          for (const key of Object.keys(malformed)) Reflect.deleteProperty(malformed, key)
          return response
        }
      }
    }, 1500, 5)
    expect(result).toMatchObject({ iterations: 0, errors: 5, p95: null, errorMessage: 'invalid benchmark response' })
  })

  it('overwrites a previous success with a new failure report when the engine is missing', async () => {
    const out = 'memory://gate5.json'
    let stored = JSON.stringify({ pass: true, runId: 'old' })
    const save = vi.spyOn(fs, 'writeFile').mockImplementation(async (path, data) => {
      expect(path).toBe(out)
      if (typeof data !== 'string') throw new Error('expected JSON')
      stored = data
    })
    try {
      await expect(main(['--engine', '/nonexistent/gate5-engine', '--out', out])).rejects.toThrow()
      expect(save).toHaveBeenCalledTimes(1)
      const report = JSON.parse(stored) as Record<string, unknown>
      expect(report.pass).toBe(false)
      expect(report.runId).toMatch(/^[a-f0-9-]{36}$/u)
      expect(report.startedAt).toMatch(/^\d{4}-\d\d-\d\dT.*Z$/u)
      expect(report.fatalError).toMatch(/engine\.hello/u)
      save.mockClear()
      stored = JSON.stringify({ pass: true, runId: 'stale' })
      await expect(main(['--out', 'memory://first.json', `--out=${out}`, '--unknown-flag'])).rejects.toThrow()
      expect(save).toHaveBeenCalledTimes(1)
      const argErrorReport = JSON.parse(stored) as Record<string, unknown>
      expect(argErrorReport.pass).toBe(false)
      expect(argErrorReport.runId).toMatch(/^[a-f0-9-]{36}$/u)
    } finally {
      save.mockRestore()
    }
  })

  it('catches punctuated/compacted composite PII, repeated wrong-type markers, split PEM bodies, and prefix-stripped secrets', async () => {
    const world151 = cases.find(c => c.id === 'world_interview-151')!
    const world152 = cases.find(c => c.id === 'world_interview-152')!
    const secret001 = cases.find(c => c.id === 'secrets-001')!
    const secret013 = cases.find(c => c.id === 'secrets-013')!
    const result = await evaluateGate5Cases([world151, world152, secret001, secret013], async (params) => {
      const text = params.segments[0]!.text
      if (params.request_id === 'world_interview-151') {
        // Mask student name and phone cleanly so ONLY punctuated grade/class/number triggers retention failure.
        const obfuscated = text
          .replace('3학년 2반 5번', '3학년 2반, 5번')
          .replace('모모', '[ALIAS_PERSON_ABCDEF]')
          .replace(/\d{3}-\d{4}-\d{4}/u, '[REDACTED_PHONE]')
        return { ...reply(params, `${obfuscated} [REDACTED_STUDENT_ID]`), raw_send_blocked: true }
      }
      if (params.request_id === 'world_interview-152') {
        // Removes all raw sensitive strings, but repeats [REDACTED_PHONE] instead of masking STUDENT_ID/PERSON/RRN types.
        return { ...reply(params, '인터뷰 · [REDACTED_PHONE] [REDACTED_PHONE] [REDACTED_PHONE]'), raw_send_blocked: true }
      }
      if (params.request_id === 'secrets-001') {
        const bodyOnly = text.replace(/sk-/u, '')
        return { ...reply(params, `${bodyOnly} [REDACTED_SECRET]`), raw_send_blocked: true }
      }
      const lines = text.split('\n')
      const body = lines[1] ?? ''
      const splitBody = `${body.slice(0, 20)}\n${body.slice(20)}`
      return { ...reply(params, `${splitBody} [REDACTED_SECRET]`), raw_send_blocked: true }
    })
    expect(result.securityFailures.map(f => f.id).sort()).toEqual(['secrets-001', 'secrets-013', 'world_interview-151', 'world_interview-152'])
    expect(result.securityInvariants.pass).toBe(false)
    expect(result.securityInvariants.secretMisses).toBe(2)
    expect(result.securityInvariants.requiredPiiMisses).toBe(1)
  })

  it.each([false, true])('awaits child exit and cleans up pipes (ignore shutdown and SIGTERM = %s)', async (stubborn) => {
    const child = spawn(process.execPath, ['-e', `
      const stubborn = ${String(stubborn)}
      if (stubborn) process.on('SIGTERM', () => {})
      setInterval(() => {}, 1000)
      require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
        const {id, method} = JSON.parse(line)
        if (stubborn && method === 'engine.shutdown') return
        console.log(JSON.stringify({jsonrpc:'2.0', id, result: {model_loaded:false}}))
      })
    `], { stdio: ['pipe', 'pipe', 'ignore'], env: {} })
    const write = vi.spyOn(child.stdin, 'write')
    const engine = connectGate5Sidecar(child)
    try {
      expect((await engine.health()).model_loaded).toBe(false)
      await engine.stop()
      expect(write.mock.calls.some(([line]) => String(line).includes('engine.shutdown'))).toBe(true)
      if (process.platform !== 'win32') expect(child.signalCode).toBe(stubborn ? 'SIGKILL' : 'SIGTERM')
      expect(child.stdin.destroyed && child.stdout.destroyed).toBe(true)
      expect(child.listenerCount('error')).toBe(0)
      expect(child.listenerCount('exit')).toBe(0)
      expect(child.listenerCount('close')).toBe(0)
    } finally {
      write.mockRestore()
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    }
  }, 10_000)

  it.runIf(hasRuntime)('checks security on ten fixtures per category with the real Rust sidecar and Kestrel', async () => {
    expect(await smokeGate5Security(sample)).toEqual([])
  }, 120_000)
})
