/**
 * 영어 사전(`<WORK>/en/<ns>.json`)을 150키 안팎으로 나눠 Gemini 4 Neon Medium에게 보내고
 * 한국어를 받는다. 받은 원문은 `<WORK>/neon/<ns>-<n>.md`, 묶음마다 걸러 낸 JSON은
 * `<WORK>/ko-parts/<ns>-<n>.json`, 이름공간이 다 모이면 `<WORK>/ko/<ns>.json`에 쓴다.
 *
 * - 호출마다 새 세션(`agy -p`)이고 동시에 3개까지 돈다.
 * - 묶음은 JSON이 깨졌거나 키·자리표시자가 다르면 다시 보낸다. 세 번 실패하면 건너뛰고
 *   `<WORK>/failed.json`에 적는다(그 키는 영어로 남는다).
 * - 이미 받은 묶음과 이름공간은 건너뛴다. `--force`면 다시 받는다.
 *
 * 실행: `pnpm exec tsx packages/moran/desktop-ko/scripts/translate.ts [--force] [ns…]`
 * (이름공간을 주지 않으면 번역할 이름공간 모두를 화면에 많이 보이는 순서로 돈다.)
 * 파일 하나: `… translate.ts --in <영어.json> --as <이름> --pkg <패키지>`(셸 사전에 쓴다). 결과는
 * 이름공간과 같은 자리(`<WORK>/ko/<이름>.json`)에 쓴다.
 */
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Dict, PKG, WORK, nsFile, readJson, writeJson } from './lib.ts'
import { placeholders, sameMultiset } from './checks.ts'

/** 패키지마다 화면 어디에 쓰이는지(번역 지시문에 싣는다). */
const PACKAGE_CONTEXT: Record<string, string> = {
  'ui-conversation': '대화 화면 전체: 홈 화면, 메시지 목록, 입력창, 대화 상태·오류 표시',
  'ui-chat': '대화 메시지 카드: 사용자·에이전트 메시지, 실패 안내, 도구 호출 카드',
  'ui-workspace': '작업 폴더와 대화 목록, 작업 폴더 메뉴(이름 바꾸기·고정·보관 등)',
  'ui-settings-general': '설정 창의 일반 탭과 설정 창 틀(탭 이름, 저장 상태)',
  'ui-settings-models': '설정 창의 모델 탭: 모델 제공자, API 키, 모델 목록, 처음 설정 안내',
  'ui-settings-agent-loop': '설정 창의 에이전트 실행 칸',
  'ui-settings-shell': '설정 창의 셸(명령 실행 환경) 칸',
  'ui-settings-subagent': '설정 창의 하위 에이전트 칸',
  'ui-settings-web-search': '설정 창의 웹 검색 칸',
  'ui-settings-plugin-inventory': '설정 창의 설치된 플러그인 목록 칸',
  'ui-settings-plugins': '설정 창의 내장 플러그인 탭(탭 이름과 소개 한 줄)',
  'ui-plugin-manager': '사이드바의 플러그인 화면: 설치한 플러그인 목록, 켜기·끄기, 플러그인 추가·업데이트·제거 대화상자, 플러그인 상세와 구성 요소',
  'ui-plugin-market': '플러그인 화면의 둘러보기 탭: 플러그인 인덱스 추가·관리, 검색·분류, 설치 확인',
  'ui-settings-session-log': '설정 창의 대화 기록 보내기 칸',
  'ui-approval': '에이전트가 명령 실행·파일 수정 허락을 구하는 승인 카드',
  'ui-commands': '명령 팔레트(단축키로 여는 명령 검색 창)',
  'ui-layout': '화면 배치 명령 이름',
  'ui-shortcuts': '단축키 설정과 단축키 오류 안내',
  'locale': '여러 화면이 같이 쓰는 공통 낱말(확인·취소·복사 등)과 언어 설정 칸',
  'ui-trajectory': '실행 흐름 화면: 에이전트 실행 과정을 시간축으로 보는 도구 막대와 항목',
  'ui-schedule': '예약된 작업 화면: 작업 목록, 예약 만들기·편집, 실행 기록',
  'ui-sidebar-documentpreview': '오른쪽 패널의 문서 미리보기(PDF, 엑셀, 오피스, 그림, 코드, HTML, Markdown)',
  'ui-sidebar-files': '오른쪽 패널의 파일 목록',
  'ui-sidebar-right': '오른쪽 패널 틀(탭, 열기·닫기)',
  'ui-sidebar-terminal': '오른쪽 패널의 터미널',
  'ui-sidebar-browser': '오른쪽 패널의 내장 브라우저',
  'ui-open-in-app': '파일·폴더를 다른 앱(편집기, Finder 등)에서 열기 메뉴',
  'ui-deliverables': '작업 결과물 파일 목록과 미리보기',
  'ui-agent-preset': '설정 창의 에이전트 프리셋 칸(기본 모드, 제작 모드)과 안내문',
  'ui-subagent': '하위 에이전트 실행 카드',
  'ui-jobs': '백그라운드 작업 목록',
  'ui-user-questions': '에이전트가 사용자에게 묻는 질문 카드',
  'ui-agent-team': '팀 모드(여러 에이전트) 표시',
  'ui-permission-presets': '권한 모드 고르기(입력창 옆)와 설정 칸, 전체 권한 확인 대화상자',
  'ui-theme': '설정 창의 화면 테마 칸',
  'ui-message-feedback': '메시지 피드백(좋아요·싫어요) 단추와 의견 입력',
  'ui-workflow-run': '워크플로 실행 카드',
  'ui-plan': '계획 모드와 계획 카드',
  'ui-reference': '대화에 붙인 참조(파일·대화) 칩',
  'ui-file-actions': '파일 메뉴 동작',
  'ui-goal': '대화 목표 표시',
  'ui-input-trigger': '입력창에서 /를 치면 뜨는 슬래시 명령 메뉴',
  'ui-skill': '스킬 표시',
  'ui-entry-customization': '사이드바 항목 꾸미기와 제작 모드 예시 프롬프트',
  'ui-context-menu': '오른쪽 클릭 메뉴',
  'ui-secret-mask': '비밀값 가리기 표시',
  'ui-file-drag': '파일 끌어 놓기 안내',
  'ui-cordis': '플러그인 개발 화면(Cordis 플러그인 구조 보기)',
  'message-quotes': '메시지 인용',
  'session-log-export': '대화 기록 내려받기',
  'client-ui-voice-input': '음성 입력(말을 글로 받아쓰기): 입력창의 마이크 단추, 처음 준비 안내, 모델 내려받기 진행과 오류 조언, 설정 화면. 음성 인식은 이 컴퓨터에서 돈다(원문의 "machine running MoRanCode"는 "이 컴퓨터")',
  'client-ui-action-cards': '맞춤 추천 카드의 틀(답 아래에 붙는 제안 카드의 공통 단추와 상태)',
  'client-ui-creation-recommendations': '맞춤 추천: 계속 쓸 개인 페이지·작은 도구를 만들자고 제안하는 카드와 만드는 과정·되돌리기',
  'client-ui-plugin-recommendations': '맞춤 추천: 부족한 기능을 채울 플러그인을 켜자고 제안하는 카드',
  'cua': '컴퓨터 제어(에이전트가 Mac 앱을 직접 조작): 권한 설정 화면, 앱 접근 승인 위험 안내, 앱별 허용 목록. "Computer use"는 "컴퓨터 제어", macOS 권한 이름은 "손쉬운 사용"(Accessibility)과 "화면 기록"(Screen Recording)',
  'desktop-shell': 'Electron 데스크톱 셸: macOS 메뉴, 트레이, 종료 확인, 시작 실패 창, 환영(로그인) 창, 업데이트 창. 메뉴 항목은 macOS 한국어 표준 이름을 따른다',
}

const MAX_KEYS = 150
const CONCURRENCY = 3
const ATTEMPTS = 3
const TIMEOUT_MS = 8 * 60_000

/** GLOSSARY.md에서 지시문에 싣는 절(말투부터 끝까지). */
function glossaryText(): string {
  const text = readFileSync(join(PKG, 'GLOSSARY.md'), 'utf8')
  return text.slice(text.indexOf('## 말투'))
}

function buildPrompt(ns: string, pkg: string, part: number, parts: number, en: Dict, glossary: string): string {
  return [
    '너는 데스크톱 앱 "MoRanCode Desktop"의 화면 문구를 영어에서 한국어로 옮긴다. 학교 교사가 쓰는 AI 작업 에이전트 앱이다(작업 폴더의 파일을 읽고 고치고 명령을 실행한다).',
    '',
    '## 옮길 문구가 쓰이는 곳',
    `- 패키지: ${pkg} — ${PACKAGE_CONTEXT[pkg] ?? '앱 화면'}`,
    `- 사전 이름공간: ${ns} (${part}/${parts}묶음)`,
    '- 키 경로(점으로 나뉜 이름)가 화면 자리를 알려 준다: `title`은 제목, `description`·`hint`는 설명 문장, `aria`·`label`은 보조 기술용 이름, `button`·`action`·동사 이름은 단추, `error`·`failed`는 오류 문구, `placeholder`는 입력창 자리 문구다.',
    '',
    '## 규칙',
    '- 아래 용어집과 말투를 반드시 따른다.',
    '- 키는 하나도 바꾸거나 빼거나 더하지 않는다. 입력과 같은 키를 모두 돌려준다.',
    '- 자리표시자 `{이름}`은 중괄호와 이름까지 그대로 둔다(번역하지 않는다). 줄바꿈 `\\n`, Markdown, 코드, 슬래시 명령, 주소, 파일 이름은 그대로 둔다.',
    '- 단추·라벨은 짧게. 한국어가 영어 원문보다 눈에 띄게 길어지지 않게 한다.',
    '- 값이 고유명사·코드·단위뿐이면(예: "JSON", "PDF", "{count}") 그대로 둔다.',
    '- 답은 JSON 객체 하나만 낸다. 설명, 머리말, 코드 울타리 밖의 글을 쓰지 않는다.',
    '',
    glossary,
    '',
    '## 옮길 문구(JSON)',
    JSON.stringify(en, null, 2),
  ].join('\n')
}

/** 응답에서 JSON 객체를 꺼낸다. */
export function parseReply(raw: string): Dict {
  const fenced = /```(?:json)?\s*\n([\s\S]*?)\n```/.exec(raw)
  const body = fenced ? fenced[1] : raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)
  const value: unknown = JSON.parse(body)
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('JSON 객체가 아니다')
  const out: Dict = {}
  for (const [k, v] of Object.entries(value)) {
    if (typeof v !== 'string') throw new Error(`값이 문자열이 아니다: ${k}`)
    out[k] = v
  }
  return out
}

function checkPart(en: Dict, ko: Dict): string | undefined {
  const missing = Object.keys(en).filter(k => !(k in ko))
  const extra = Object.keys(ko).filter(k => !(k in en))
  if (missing.length || extra.length) return `키가 다르다(빠짐 ${missing.slice(0, 5).join(', ')} / 더함 ${extra.slice(0, 5).join(', ')})`
  for (const k of Object.keys(en)) {
    if (!sameMultiset(placeholders(en[k]), placeholders(ko[k]))) return `자리표시자가 다르다: ${k}`
  }
  return undefined
}

function runAgy(prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('agy', ['--model', 'gemini-4-neon-medium', '--effort', 'medium', '--mode', 'plan', '-p', prompt], { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    const timer = setTimeout(() => { child.kill('SIGTERM'); reject(new Error('시간 초과')) }, TIMEOUT_MS)
    child.stdout.on('data', (d: Buffer) => { out += d.toString() })
    child.stderr.on('data', (d: Buffer) => { err += d.toString() })
    child.on('error', (e) => { clearTimeout(timer); reject(e) })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve(out)
      else reject(new Error(`agy 종료 코드 ${code}: ${err.slice(-300)}`))
    })
  })
}

/** 화면에 많이 보이는 순서. 여기 없는 이름공간은 뒤에 이름순으로 붙는다. */
const PRIORITY = ['conversation', 'chat', 'workspace', 'settings', 'settings.models', 'settings.agentLoop', 'settings.shell', 'settings.subagent',
  'settings.webSearch', 'settings.pluginInventory', 'settings.sessionLog', 'settings.theme', 'settings.permission', 'settings.agentPreset',
  'settings.locale', 'approval', 'permission.access', 'command', 'shortcuts.layout', 'common', 'shortcuts']

interface Index { [ns: string]: { pkg: string; keys: number; skip?: string } }

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const force = args.includes('--force')
  const option = (name: string): string | undefined => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
  const input = option('--in')
  const index = readJson<Index>(join(WORK, 'en', '_index.json'))
  const sources = new Map<string, string>()
  if (input !== undefined) {
    const as = option('--as') ?? 'file'
    const en = readJson<Dict>(input)
    index[as] = { pkg: option('--pkg') ?? as, keys: Object.keys(en).length }
    sources.set(as, input)
  }
  const optionValues = new Set(['--in', '--as', '--pkg'].map(option))
  const wanted = input !== undefined ? [option('--as') ?? 'file'] : args.filter(a => !a.startsWith('--') && !optionValues.has(a))
  const all = Object.keys(index).filter(ns => !index[ns].skip)
  const order = wanted.length > 0
    ? wanted
    : [...PRIORITY.filter(ns => all.includes(ns)), ...all.filter(ns => !PRIORITY.includes(ns)).sort()]
  const glossary = glossaryText()
  const failedFile = join(WORK, 'failed.json')
  const failed: Record<string, string> = existsSync(failedFile) ? readJson(failedFile) : {}

  interface Job { ns: string; part: number; parts: number; en: Dict; partFile: string }
  const jobs: Job[] = []
  const byNs = new Map<string, Job[]>()
  for (const ns of order) {
    if (!index[ns]) throw new Error(`모르는 이름공간: ${ns}`)
    const nsOut = join(WORK, 'ko', `${nsFile(ns)}.json`)
    if (!force && existsSync(nsOut)) continue
    const en = readJson<Dict>(sources.get(ns) ?? join(WORK, 'en', `${nsFile(ns)}.json`))
    const keys = Object.keys(en)
    const parts = Math.max(1, Math.ceil(keys.length / MAX_KEYS))
    const size = Math.ceil(keys.length / parts)
    const list: Job[] = []
    for (let i = 0; i < parts; i++) {
      const slice: Dict = {}
      for (const k of keys.slice(i * size, (i + 1) * size)) slice[k] = en[k]
      const partFile = join(WORK, 'ko-parts', `${nsFile(ns)}-${i + 1}.json`)
      const job = { ns, part: i + 1, parts, en: slice, partFile }
      list.push(job)
      if (force || !existsSync(partFile)) jobs.push(job)
    }
    byNs.set(ns, list)
  }
  console.log(`이름공간 ${byNs.size}개, 보낼 묶음 ${jobs.length}개`)

  let next = 0
  const worker = async (): Promise<void> => {
    while (next < jobs.length) {
      const job = jobs[next++]
      const label = `${job.ns}-${job.part}`
      const prompt = buildPrompt(job.ns, index[job.ns].pkg, job.part, job.parts, job.en, glossary)
      let lastError = ''
      for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
        try {
          const raw = await runAgy(prompt)
          writeFileSync(join(WORK, 'neon', `${nsFile(job.ns)}-${job.part}.md`), raw)
          const ko = parseReply(raw)
          const problem = checkPart(job.en, ko)
          if (problem) throw new Error(problem)
          const ordered: Dict = {}
          for (const k of Object.keys(job.en)) ordered[k] = ko[k]
          writeJson(job.partFile, ordered)
          delete failed[label]
          console.log(`완료 ${label} (${Object.keys(job.en).length}키, ${attempt}번째)`)
          lastError = ''
          break
        } catch (error) {
          lastError = error instanceof Error ? error.message : String(error)
          console.log(`실패 ${label} ${attempt}번째: ${lastError.slice(0, 200)}`)
        }
      }
      if (lastError) failed[label] = lastError
      writeJson(failedFile, failed)
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))

  for (const [ns, list] of byNs) {
    if (!list.every(j => existsSync(j.partFile))) { console.log(`모이지 않음 ${ns}`); continue }
    const merged: Dict = {}
    for (const j of list) Object.assign(merged, readJson<Dict>(j.partFile))
    writeJson(join(WORK, 'ko', `${nsFile(ns)}.json`), merged)
  }
  console.log(`실패한 묶음 ${Object.keys(failed).length}개`)
}

await main()
