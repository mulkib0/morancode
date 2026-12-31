/**
 * Unit and isolated local integration tests for real tutorial Host operations:
 * workspace prep, secret scanning, asset packing, Git versioning against a bare local remote,
 * HTTP Deployment Protection checks, and static PostgreSQL RLS + Storage policy audits.
 */
import { execFile } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import {
  commitAndPush,
  compareGitVersions,
  inspectGitFiles,
  prepareGitRepo,
} from '../src/tutorial-ops/git.ts'
import {
  inspectTutorialApp,
  prepareTutorialProject,
  SAMPLE_ASSET_FILES,
} from '../src/tutorial-ops/project.ts'
import {
  ATLAS_SCHEMA_SQL,
  authAdminHeaders,
  resolveProjectApiKeysFromRows,
} from '../src/tutorial-ops/supabase.ts'
import { verifyDeployedUrl } from '../src/tutorial-ops/vercel.ts'

const execFileAsync = promisify(execFile)
const tempDirs: string[] = []

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true })
    }
  }
})

describe('tutorial project preparation & inspection', () => {
  it('prepares school-bio-atlas with 6 sample WebPs and .gitignore, and rejects Desktop repo root', async () => {
    const workspace = await makeTempDir('moran-atlas-ws-')
    const info = await prepareTutorialProject(workspace)
    expect(info.projectDir).toBe(join(workspace, 'school-bio-atlas'))
    expect(info.assetsReady).toBe(true)
    expect(info.files).toContain('.gitignore')
    for (const asset of SAMPLE_ASSET_FILES) {
      expect(info.files).toContain(`assets/${asset}`)
    }

    const desktopRepoRoot = resolve(import.meta.dirname, '..', '..', '..', '..')
    await expect(prepareTutorialProject(desktopRepoRoot)).rejects.toThrow(/MoRanCode repository/)
  })

  it('validates real HTML requirements, blocks secrets, and packs local CSS/JS/WebP assets', async () => {
    const workspace = await makeTempDir('moran-atlas-inspect-')
    const prep = await prepareTutorialProject(workspace)

    await writeFile(join(prep.projectDir, 'index.html'), '<html><body><h1>Hello</h1></body></html>', 'utf8')
    const incomplete = await inspectTutorialApp(workspace, null, 'ask')
    expect(incomplete.exists).toBe(true)
    expect(incomplete.ready).toBe(false)
    expect(incomplete.missingReasons).toContain('photo')
    expect(incomplete.missingReasons).toContain('interactive-switch')

    await writeFile(join(prep.projectDir, 'app.js'), 'document.querySelector("button")?.addEventListener("click", () => {});\n', 'utf8')
    await writeFile(
      join(prep.projectDir, 'index.html'),
      [
        '<!doctype html><html><head><title>우리 학교 생물도감</title></head><body>',
        '<h1>칠성무당벌레</h1>',
        '<img src="./assets/atlas-bug2.webp" alt="칠성무당벌레" />',
        '<button type="button">다음 생물</button>',
        '<script src="./app.js"></script>',
        '</body></html>',
      ].join('\n'),
      'utf8',
    )
    const valid = await inspectTutorialApp(workspace, null, 'ask')
    expect(valid.ready).toBe(true)
    expect(valid.secretIssues).toEqual([])
    expect(valid.packedHtml).toContain('data:image/webp;base64,')
    expect(valid.packedHtml).toContain('moran-atlas-preview')

    const jwtPayload = Buffer.from(JSON.stringify({ role: 'service_role', ref: 'demo' })).toString('base64url')
    const fakeServiceJwt = `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.${jwtPayload}.sigtoken1234567890`
    await writeFile(join(prep.projectDir, 'leak.js'), `window.KEY = "${fakeServiceJwt}";\n`, 'utf8')
    const leaked = await inspectTutorialApp(workspace, null, 'ask')
    expect(leaked.ready).toBe(false)
    expect(leaked.secretIssues.some(item => item.includes('leak.js'))).toBe(true)
  })
})

describe('isolated git versioning & local bare remote', () => {
  it('excludes sensitive files, commits v1/v2 to bare remote, and compares without losing dirty edits', async () => {
    const workspace = await makeTempDir('moran-atlas-git-ws-')
    const bareRemote = await makeTempDir('moran-atlas-bare-')
    await execFileAsync('git', ['init', '--bare', '-b', 'main', bareRemote])

    const prep = await prepareTutorialProject(workspace)
    const projectDir = prep.projectDir
    const v1Html = [
      '<!doctype html><html><head><title>생물도감 v1</title></head><body>',
      '<img src="./assets/atlas-bug2.webp" alt="칠성무당벌레" /><select><option>화단</option><option>연못</option></select>',
      '<button>곤충</button><button>전체</button></body></html>',
    ].join('\n')
    await writeFile(join(projectDir, 'index.html'), v1Html, 'utf8')
    await writeFile(join(projectDir, '.env.local'), 'DB_PASSWORD=supersecretpassword\n', 'utf8')
    await writeFile(join(projectDir, 'students.xlsx'), 'binary-placeholder', 'utf8')
    await mkdir(join(projectDir, 'originals'), { recursive: true })
    await writeFile(join(projectDir, 'originals', 'raw.txt'), 'original metadata', 'utf8')

    const files = await inspectGitFiles(projectDir)
    expect(files.entries.find(e => e.path === 'index.html')?.kind).toBe('app')
    expect(files.entries.find(e => e.path === '.env.local')?.kind).toBe('secret')
    expect(files.entries.find(e => e.path === 'students.xlsx')?.kind).toBe('excluded')
    expect(files.entries.find(e => e.path === 'originals/raw.txt')?.kind).toBe('excluded')

    const blocked = await prepareGitRepo(projectDir, ['index.html', '.env.local'])
    expect(blocked.ok).toBe(false)
    expect(blocked.error).toContain('.env.local')

    const safePrep = await prepareGitRepo(projectDir, ['index.html'])
    expect(safePrep.ok).toBe(true)
    await execFileAsync('git', ['remote', 'add', 'origin', bareRemote], { cwd: projectDir })

    const c1 = await commitAndPush(projectDir, {
      sessionId: 'test-session',
      message: '첫 관찰 카드와 분류 저장',
      tag: 'atlas-v1',
      push: true,
      createRemote: false,
    })
    expect(c1.ok).toBe(true)
    expect(c1.pushed).toBe(true)
    expect(c1.shortHash).toBeTruthy()

    const v2Html = `${v1Html}\n<!-- memo added -->\n<textarea placeholder="관찰 메모"></textarea>\n`
    await writeFile(join(projectDir, 'index.html'), v2Html, 'utf8')
    const c2 = await commitAndPush(projectDir, {
      sessionId: 'test-session',
      message: '관찰 메모 기능 추가',
      tag: 'atlas-v2',
      push: true,
      createRemote: false,
    })
    expect(c2.ok).toBe(true)
    expect(c2.pushed).toBe(true)
    expect(c2.commitHash).not.toBe(c1.commitHash)

    const dirtyDraft = `${v2Html}\n<!-- uncommitted teacher draft -->\n`
    await writeFile(join(projectDir, 'index.html'), dirtyDraft, 'utf8')
    const compared = await compareGitVersions(projectDir, 'atlas-v1', 'atlas-v2')
    expect(compared.ok).toBe(true)
    expect(compared.baseHtml).toContain('생물도감 v1')
    expect(compared.headHtml).toContain('관찰 메모')
    expect(compared.diff).toContain('+<!-- memo added -->')
    expect(await readFile(join(projectDir, 'index.html'), 'utf8')).toBe(dirtyDraft)
  })
})

describe('vercel deployment protection verification', () => {
  it('distinguishes public 200 HTML from 401 and 302 SSO redirects', async () => {
    const server = createServer((req, res) => {
      if (req.url === '/public') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        res.end('<!doctype html><html><head><title>우리 학교 생물도감</title></head><body>ok</body></html>')
        return
      }
      if (req.url === '/protected-401') {
        res.writeHead(401, { 'content-type': 'text/html; charset=utf-8' })
        res.end('<html><body>Vercel Authentication Required</body></html>')
        return
      }
      if (req.url === '/protected-sso') {
        res.writeHead(302, { Location: 'https://vercel.com/_vercel/sso-api/login' })
        res.end('')
        return
      }
      res.writeHead(404)
      res.end('not found')
    })

    await new Promise<void>((resolveListen) => {
      server.listen(0, '127.0.0.1', () => { resolveListen() })
    })
    try {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      const base = `http://127.0.0.1:${String(port)}`

      const okRes = await verifyDeployedUrl(`${base}/public`)
      expect(okRes).toMatchObject({
        ok: true,
        statusCode: 200,
        publiclyReachable: true,
        protectionBlocked: false,
        title: '우리 학교 생물도감',
      })

      const res401 = await verifyDeployedUrl(`${base}/protected-401`)
      expect(res401).toMatchObject({
        ok: false,
        statusCode: 401,
        publiclyReachable: false,
        protectionBlocked: true,
      })

      const resSso = await verifyDeployedUrl(`${base}/protected-sso`)
      expect(resSso).toMatchObject({
        ok: false,
        statusCode: 302,
        publiclyReachable: false,
        protectionBlocked: true,
      })
    } finally {
      await new Promise<void>((resolveClose) => { server.close(() => { resolveClose() }) })
    }
  })
})

describe('supabase RLS & private storage SQL policy audit', () => {
  it('grants private schema usage, enables RLS on all tables, and locks storage & approvals', () => {
    expect(ATLAS_SCHEMA_SQL).toContain('grant usage on schema private to authenticated;')
    for (const table of ['public.atlas_classes', 'public.atlas_members', 'public.atlas_observations']) {
      expect(ATLAS_SCHEMA_SQL).toContain(`alter table ${table} enable row level security;`)
    }
    expect(ATLAS_SCHEMA_SQL).toContain("values ('atlas-photos', 'atlas-photos', false,")
    expect(ATLAS_SCHEMA_SQL).toContain("and status = 'pending'")
    expect(ATLAS_SCHEMA_SQL).toContain('and team_number = private.my_team_number(class_id)')
    expect(ATLAS_SCHEMA_SQL).toContain('using (private.is_class_teacher(class_id))')
    expect(ATLAS_SCHEMA_SQL).toContain('and private.try_uuid((storage.foldername(name))[1]) = o.class_id')
  })

  it('skips masked sb_secret keys in favor of legacy service_role JWT and formats headers by key type', () => {
    const legacySvc = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig123456'
    const resolved = resolveProjectApiKeysFromRows([
      { name: 'anon', type: 'legacy', api_key: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.anon.sig' },
      { name: 'service_role', type: 'legacy', api_key: legacySvc },
      { name: 'default', type: 'publishable', api_key: 'sb_publishable_demo12345' },
      { name: 'default', type: 'secret', api_key: 'sb_secret_z5••••••••••••••••••••' },
    ])
    expect(resolved).toEqual({
      publishableKey: 'sb_publishable_demo12345',
      secretKey: legacySvc,
    })
    expect(authAdminHeaders(legacySvc)).toEqual({
      apikey: legacySvc,
      Authorization: `Bearer ${legacySvc}`,
      'content-type': 'application/json',
    })

    const unmaskedSecret = 'sb_secret_unmasked_value_123'
    const revealed = resolveProjectApiKeysFromRows([
      { name: 'default', type: 'publishable', api_key: 'sb_publishable_demo12345' },
      { name: 'service_role', type: 'legacy', api_key: legacySvc },
      { name: 'default', type: 'secret', api_key: unmaskedSecret },
    ])
    expect(revealed?.secretKey).toBe(unmaskedSecret)
    expect(authAdminHeaders(unmaskedSecret)).toEqual({
      apikey: unmaskedSecret,
      'content-type': 'application/json',
    })

    // [REDACTED] 치환 문자열은 절대 유효한 키로 받아들이지 않는다.
    const redacted = resolveProjectApiKeysFromRows([
      { name: 'default', type: 'publishable', api_key: '[REDACTED]' },
      { name: 'default', type: 'secret', api_key: '[REDACTED]' },
      { name: 'service_role', type: 'legacy', api_key: '[REDACTED]' },
    ])
    expect(redacted).toBeNull()
  })
})

describe('inspectTutorialApp interview PRD checks', () => {
  it('requires visible memo guidance above input, sibling plan isolation, distinct counts, and deterministic sha256', async () => {
    const ws = await mkdtemp(join(tmpdir(), 'moran-world-ops-prd-'))
    const appDir = join(ws, 'school-bio-atlas')
    await mkdir(appDir, { recursive: true })
    try {
      const placeholderOnlyHtml = [
        '<!doctype html><html><body>',
        '<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js"></script>',
        '<script>supabase.auth.signInWithPassword(); const status="pending"; const list="승인 검토";</script>',
        '<textarea placeholder="어떤 색과 무늬가 보이나요?"></textarea>',
        '</body></html>',
      ].join('\n')
      await writeFile(join(appDir, 'index.html'), placeholderOnlyHtml, 'utf8')
      const placeholderCheck = await inspectTutorialApp(ws, null, 'permission', '어떤 색과 무늬가 보이나요?')
      expect(placeholderCheck.visibleMemoGuidanceMatched).toBe(false)
      expect(placeholderCheck.ready).toBe(false)
      expect(placeholderCheck.missingReasons).toContain('memo-guidance-visible-above-input')
      expect(placeholderCheck.contentSha256).toMatch(/^[a-f0-9]{64}$/u)

      const visibleLabelHtml = placeholderOnlyHtml.replace(
        '<textarea',
        '<label for="memo">어떤 색과 무늬가 보이나요?</label>\n<textarea id="memo"',
      )
      await writeFile(join(appDir, 'index.html'), visibleLabelHtml, 'utf8')
      await writeFile(join(appDir, 'PRD.md'), '# leaked PRD\n', 'utf8')
      const leakedCheck = await inspectTutorialApp(ws, null, 'permission', '어떤 색과 무늬가 보이나요?')
      expect(leakedCheck.visibleMemoGuidanceMatched).toBe(true)
      expect(leakedCheck.hasPrdLeakInApp).toBe(true)
      expect(leakedCheck.ready).toBe(false)
      expect(leakedCheck.missingReasons).toContain('prd-leaked-into-app')

      await rm(join(appDir, 'PRD.md'))
      await mkdir(join(ws, 'school-bio-atlas-plan'), { recursive: true })
      await writeFile(join(ws, 'school-bio-atlas-plan', 'PRD.md'), '# isolated plan\n', 'utf8')
      const cleanPerm = await inspectTutorialApp(ws, null, 'permission', '어떤 색과 무늬가 보이나요?')
      expect(cleanPerm.hasPrdLeakInApp).toBe(false)
      expect(cleanPerm.visibleMemoGuidanceMatched).toBe(true)
      expect(cleanPerm.ready).toBe(true)

      const encodedLabelHtml = placeholderOnlyHtml.replace(
        '<textarea',
        '<label for="memo">색 &amp; 무늬를 적어&#32;주세요</label>\n<textarea id="memo"',
      )
      await writeFile(join(appDir, 'index.html'), encodedLabelHtml, 'utf8')
      const encodedCheck = await inspectTutorialApp(ws, null, 'permission', '색 & 무늬를 적어 주세요')
      expect(encodedCheck.visibleMemoGuidanceMatched).toBe(true)
      expect(encodedCheck.ready).toBe(true)

      const mapHtml = [
        '<!doctype html><html><body>',
        '<button>화단</button><button>연못</button><button>운동장</button>',
        '<button>봄</button><button>여름</button>',
        '<div>관찰 2건 · 생물 이름 1개 (예시와 실제 학급 집계를 구분해 해석하세요)</div>',
        '<h1>봄 화단 탐구 질문</h1>',
        '<textarea id="memo">무엇을 하고 있었나요?</textarea>',
        '</body></html>',
      ].join('\n')
      await writeFile(join(appDir, 'index.html'), mapHtml, 'utf8')
      const ownCheck = await inspectTutorialApp(ws, null, 'own')
      expect(ownCheck.hasDistinctCounts).toBe(true)
      expect(ownCheck.ready).toBe(true)

      // secretIssues가 있으면 packedHtml을 반환하지 않는다.
      await writeFile(join(appDir, 'index.html'), '<!doctype html><html><body>sb_secret_leaked_key_123456</body></html>', 'utf8')
      const secretCheck = await inspectTutorialApp(ws, null, 'ask')
      expect(secretCheck.secretIssues.length).toBeGreaterThan(0)
      expect(secretCheck.packedHtml).toBeNull()

      // 프리뷰 텔레메트리 스크립트는 password / hidden 입력 값을 전송하지 않는다.
      await writeFile(join(appDir, 'index.html'), '<!doctype html><html><body><input type="password" /></body></html>', 'utf8')
      const safePreview = await inspectTutorialApp(ws, null, 'ask')
      expect(safePreview.packedHtml).toContain("inputType==='password'")
      expect(safePreview.packedHtml).toContain("inputType==='hidden'")

      // 프로젝트 폴더 밖을 가리키는 심볼릭 링크 index.html은 읽지 않는다.
      const outside = await mkdtemp(join(tmpdir(), 'moran-world-outside-'))
      try {
        await writeFile(join(outside, 'secret.html'), '<html>SECRET_OUTSIDE_CONTENT</html>', 'utf8')
        await rm(join(appDir, 'index.html'))
        await symlink(join(outside, 'secret.html'), join(appDir, 'index.html'))
        const escaped = await inspectTutorialApp(ws, join(appDir, 'index.html'), 'ask')
        expect(escaped.packedHtml).toBeNull()
      } finally {
        await rm(outside, { recursive: true, force: true })
      }
    } finally {
      await rm(ws, { recursive: true, force: true })
    }
  })
})
