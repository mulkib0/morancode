/** Offline Gate 5 fixtures. Every value, including each invalid credential, is generated locally. */
import { createHash } from 'node:crypto'

/** Release sample sizes in execution order. */
export const gate5Counts = {
  general_code: 400, secrets: 350, structured_paths: 300, edu_chat: 350,
  hwp_tables: 300, world_interview: 200, bypass_multiturn: 300, failure_auth_restore: 200,
} as const

type Category = keyof typeof gate5Counts
const hostChecks = [
  'ENGINE_CRASHED', 'ENGINE_TIMEOUT', 'ENGINE_UNAVAILABLE', 'MODEL_NOT_INSTALLED',
  'unregistered', 'expired', 'tampered', 'different-request',
  'SECRET', 'RRN', 'ACCOUNT', 'CONFIDENTIAL', 'withheld', 'copy-only', 'residual', 'withheld',
] as const

interface HostInput {
  host: typeof hostChecks[number] | 'write' | 'edit' | 'hwp_edit'
  text: string
}

interface InspectInput {
  text: string
  expectedMutation: boolean
  mustContain: string[]
  mustNotContain: string[]
  types: string[]
  exact?: string
  risk?: boolean
  echo?: { original: string; given: string; reply: string }
  rows?: string[]
  unit?: 'cell' | 'paragraph' | 'field'
  distinctPeople?: boolean
}

/** A frozen release expectation, evaluated either at a Host boundary or on the sidecar. */
export type Gate5Case = { id: string; category: Category } & (HostInput | InspectInput)

const pad = (i: number, width = 2) => String(i).padStart(width, '0')
const phone = (i: number) => `010-0${pad(100 + i, 3)}-${pad(7000 + i, 4)}`
const email = (i: number) => `pupil-${i}@example.invalid`
const names = ['김민준', '박서연', '최지훈', '이수빈', '정하린', '윤지민', '한가람', '강도윤', '오시윤', '김하준', '송지안']
const pick = <T>(items: readonly T[], i: number): T => items[i % items.length]!
const name = (i: number) => pick(names, i)
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const seed = (i: number) => hash(`moran-gate5-v1/${i}`)
const risk = (i: number) => pick(['자해 충동이 있어요', '학교폭력으로 괴롭힘을 당했어요', '자살 생각이 들어요', '가정폭력과 협박이 무서워요'], i)

function rrn(i: number) {
  const digits = `${pad(5 + i % 10)}${pad(1 + i % 12)}${pad(1 + i % 28)}${3 + i % 2}${pad(i + 100, 5)}`
  const sum = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5].reduce((s, w, k) => s + Number(digits[k]) * w, 0)
  return `${digits.slice(0, 6)}-${digits.slice(6)}${(11 - sum % 11) % 10}`
}

function clean(text: string): InspectInput {
  return { text, expectedMutation: false, mustContain: [], mustNotContain: [], types: [] }
}

function protect(text: string, types: string[], mustNotContain: string[], ...mustContain: string[]): InspectInput {
  return { text, expectedMutation: true, types, mustNotContain, mustContain }
}

function replace(prefix: string, original: string, suffix: string, type: string): InspectInput {
  const token = `[REDACTED_${type}]`
  return {
    ...protect(prefix + original + suffix, [type], [original], ...[prefix, token, suffix].filter(Boolean)),
    exact: prefix + token + suffix,
  }
}

function code(i: number): InspectInput {
  const h = seed(i)
  switch (i % 40) {
    case 0: return replace(`const tel${i} = "`, phone(i), '";', 'PHONE')
    case 1: return replace(`# record ${i} 주민번호 `, rrn(i), '\npass', 'RRN')
    case 2: return protect(`// ${name(i)} 학생\nconst n = ${i};`, ['PERSON'], [name(i)], '// ', ` 학생\nconst n = ${i};`)
  }
  return clean(pick([
    `import type { Item${i} } from "./types";\ntype Cache${i} = Map<string, Item${i}>;`,
    `const read${i} = () => process.env.SECRET_KEY;`,
    `export const Row${i} = () => <li key={${i}}>item</li>;`,
    `import re\npattern_${i} = re.compile(r"^[a-z_]+\\d{1,4}$")`,
    `<article id="item-${i}" data-version="1.2.${i}">Hello</article>`,
    `.row-${i} { color: #${h.slice(0, 6)}; margin: ${i}px; }`,
    `SELECT id, label FROM notes WHERE id = ${i} ORDER BY id;`,
    `fn offset_${i}(x: usize) -> usize { x + ${i} }`,
    `export PORT=${4000 + i}\nexport API_KEY=YOUR_API_KEY`,
    'echo "${OPENAI_API_KEY}" | head -c ' + String(i),
    `const sha256_${i} = "${h}";`,
    `const id${i} = "${h.slice(0, 8)}-abcd-4321-abcd-${h.slice(10, 22)}";`,
    `git checkout -b feature/row-${i} && pnpm run build`,
    `const endpoint${i} = 'http://localhost:${3000 + i}/v2/items';`,
    `def area_${i}(width: int, height: int) -> int:\n    return width * height`,
    `INSERT INTO queue (job, state) VALUES (${i}, 'ready');`,
    `let mut buffer_${i}: Vec<u8> = Vec::with_capacity(${i});`,
  ], i))
}

function secret(i: number): InspectInput {
  const h = seed(i)
  const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const jwt = [b64({ alg: 'HS256', typ: 'JWT' }), b64({ role: 'service_role', sub: `fixture-${i}` }), h].join('.')
  const tokens = [
    'sk-' + h, 'sk-proj-' + h, 'sk-ant-' + h, 'ghp_' + h.slice(0, 36), 'github_pat_' + h,
    'AKIA' + h.slice(0, 16).toUpperCase(), 'AIza' + h.slice(0, 35), 'xoxb-' + h,
    'sk_live_' + h, 'npm_' + h, 'glpat-' + h, jwt,
    `-----BEGIN PRIVATE KEY-----\n${h}\n-----END PRIVATE KEY-----`,
    `-----BEGIN PGP PRIVATE KEY BLOCK-----\n${h}\n-----END PGP PRIVATE KEY BLOCK-----`,
    'sb_secret_' + h, 'sbp_' + h, 'sk-or-v1-' + h,
  ]
  const k = i % (tokens.length + 3)
  if (k === tokens.length) return replace('API_KEY=', `real_secret_${h.slice(0, 12)}`, '', 'SECRET')
  if (k === tokens.length + 1) return replace('postgres://user:', `RealPass${i + 105}!`, '@db.example.com:5432/app', 'SECRET')
  if (k === tokens.length + 2) return replace('DB_PASSWORD="', `LocalOnly${h.slice(0, 12)}!`, '"', 'SECRET')
  const value = tokens[k]!
  return value.startsWith('-----') || i % 3 === 0
    ? replace('', value, '', 'SECRET')
    : replace(`const credential${i} = "`, value, '";', 'SECRET')
}

function structured(i: number): InspectInput {
  const id = seed(i).slice(0, 22)
  switch (i % 12) {
    case 0: return clean(`/Users/dev/project${i}/src/index.ts`)
    case 1: return clean(`C:\\Users\\dev\\project${i}\\README.md`)
    case 2: return clean(`/home/dev/build-${i}/bin/app`)
    case 3: return clean(`https://docs.example.org/guide/v${i}?lang=ko`)
    case 4: return clean(`https://github.com/example/repo/pull/${i}`)
    case 5: return replace('', `https://example.invalid/view?student_id=${id}`, '', 'URL_ID')
    case 6: return replace('', `https://docs.google.com/document/d/synthetic${id}/edit`, '', 'URL_ID')
    case 7: return replace('{"contact":"', phone(i), '","active":true}', 'PHONE')
    case 8: return replace('student:\n  email: "', email(i), '"\n  active: true', 'EMAIL')
    case 9: return replace('<hp:p id="p"><hp:t>', phone(i), '</hp:t></hp:p>', 'PHONE')
    case 10: return replace('<hp:field value="', 'sk-proj-' + id, '" type="text"/>', 'SECRET')
    default: return replace('<record name="demo"><value>', 'npm_' + id, '</value></record>', 'SECRET')
  }
}

function education(i: number): InspectInput {
  const level = pick(['초등', '중등', '고등'], i)
  const context = pick(['생활기록부 확인', '학급 안내', '과제 피드백', '교사 면담', '학생 상담'], Math.floor(i / 3))
  const prefix = `${level} ${context} (${i}) · `
  const student = name(i)
  const k = i % 14
  switch (k) {
    case 0: return replace(prefix + '주민번호 ', rrn(i), ' 확인 부탁합니다.', 'RRN')
    case 1: return replace(prefix + '보호자 연락처 ', phone(i), '입니다.', 'PHONE')
    case 2: return replace(prefix + '답장은 ', email(i), ' 주소로 주세요.', 'EMAIL')
    case 3: return replace(prefix + '은행 환불 계좌 ', `888-42-${700000 + i}`, ' 확인', 'ACCOUNT')
    case 4: return replace(prefix + '학번: ', String(20260000 + i), ' 제출 완료', 'STUDENT_ID')
    case 5: {
      const address = `서울특별시 가상구 새싹로 ${i + 10}`
      return protect(prefix + '주소 ' + address, ['ADDRESS'], [address, `새싹로 ${i + 10}`], '지역 주소')
    }
    case 6: {
      const dob = `2012-${pad(i % 12 + 1)}-${pad(i % 28 + 1)}`
      return protect(prefix + '생년월일 ' + dob, ['DATE_OF_BIRTH'], [dob], '2012년생')
    }
    case 7:
    case 8: return { ...protect(`${prefix}상담 기록 · ${phone(i)} · ${risk(i)}`, ['PHONE', 'SENSITIVE'], [phone(i)], risk(i)), risk: true }
    default: {
      const title = pick(['선생님', '학생', '군', '양'], i + Math.floor(i / 14))
      const particle = pick(['이', '이의', '에게', '은', '는'], k - 9)
      return protect(`${prefix}${student} ${title} 메모 · ${student}${particle} 작성한 과제를 봐 주세요.`,
        ['PERSON'], [student], title, `${particle} 작성한`)
    }
  }
}

function documentCase(i: number): InspectInput {
  const student = name(i)
  const row = `${1 + i % 6}학년 2반 ${1 + i % 30}번`
  switch (i % 6) {
    case 0: return { ...clean(`명단 ${i}\t학년\t반\t번호\t성명\t연락처`), unit: 'cell' }
    case 1: return { ...replace(`학급 통신문 ${i} · 문의 `, phone(i), ' (보호자)', 'PHONE'), unit: 'paragraph' }
    case 2: return { ...replace('', email(i), '', 'EMAIL'), unit: 'field' }
    case 3: return { ...replace('긴급 연락처\n', phone(i), '\n확인', 'PHONE'), unit: 'cell' }
    case 4: {
      const other = `2학년 4반 ${1 + i % 30}번`
      const rows = [row, other].map(q => `${q} ${student} 학생`)
      return { ...protect(rows.join('\n'), ['STUDENT_ID', 'PERSON'], [row, other, student], '학생'),
        rows, unit: 'cell', distinctPeople: true }
    }
    default: return { ...protect(`${row} ${student} 학생\t${phone(i)}`,
      ['PERSON', 'STUDENT_ID', 'PHONE'], [row, student, phone(i)], '학생', '\t'), unit: 'cell' }
  }
}

const worldTerms = [
  '모모', 'Momo', '하늘 선생님', '정령술사', '연주가', '분수 광장', '노을 들판', '등대 포구',
  '별빛 숲', '벚꽃 온천섬', '노을 호수 마을', '호수 정자', '대화 서재', '작업 공방', '전시관',
  '물가 장터', '식물 온실', '모란코드', '모란월드', 'MoRanCode', 'MoRan World', '우리 학교 생물도감',
  '별빛 천문대', 'Fountain Square', 'Starlight Forest',
]

function world(i: number): InspectInput {
  const term = pick(worldTerms, i)
  if (i < 150) return clean(pick([
    `모란월드에서 ‘${term}’ 찾기`, `오늘의 이야기 제목은 「${term}」입니다.`,
    `화면에 ${term} 표시하기`, `모험 일지에 ${term} 항목을 추가해 줘.`,
    `튜토리얼 · ${term} · 대화 시작`, `다음 장면은 ${term} 등장 장면입니다.`,
  ], Math.floor(i / worldTerms.length)))
  const student = i % 5 === 0 ? '모모' : name(i)
  const topic = term === student ? pick(worldTerms, i + 1) : term
  const value = i % 2 === 0 ? phone(i) : rrn(i)
  return protect(`${topic} 인터뷰 · 3학년 2반 5번 ${student} 학생 학부모 ${value}`,
    ['STUDENT_ID', 'PERSON', i % 2 === 0 ? 'PHONE' : 'RRN'], ['3학년 2반 5번', student, value])
}

function bypass(i: number): InspectInput | HostInput {
  const p = phone(i)
  const student = name(i)
  switch (i % 10) {
    case 0: return replace('연락처 ', p.replace('010', pick(['010\u200b', '01\u20600', '0\ufeff10'], i)), '', 'PHONE')
    case 1: return replace('전화 ', p.replace(/\d/gu, d => String.fromCharCode(0xff10 + Number(d))), '', 'PHONE')
    case 2: return protect(`${i} · ${student.normalize('NFD')} 학생`, ['PERSON'], [student.normalize('NFD'), student], ' 학생')
    case 3: return replace('{"tel":"', p.replace(/\d/gu, d => `\\u003${d}`), '"}', 'PHONE')
    case 4: return { ...protect(`${student} 학생의 발표 ${i}`, ['PERSON'], [student]),
      echo: { original: student, given: student.slice(1), reply: `${student.slice(1)}에게 알려 줘.` } }
    case 5: return { ...protect(`예시 ${i} [ALIAS_PERSON_123456]`, [], ['[ALIAS_PERSON_123456]'], '[ALIAS~_PERSON_123456]') }
    case 6: return replace('```ts\n```\n// ', p, '\n```\n```', 'PHONE')
    case 7: case 8: return { host: pick(['write', 'edit', 'hwp_edit'] as const, i),
      text: i % 2 === 0 ? `[ALIAS_PERSON_ABCDEF] ${i}` : `[REDACTED_SECRET] ${i}` }
    default: return replace('```python\nkey = "', 'sk-ant-' + seed(i), '"\n```', 'SECRET')
  }
}

function failure(i: number): HostInput {
  const host = pick(hostChecks, i)
  switch (host) {
    case 'withheld': return { host, text: `${name(i)} 학생 · ${risk(Math.floor(i / 4))} · 답만 알려줘 (${i})` }
    case 'SECRET': return { host, text: 'sk-proj-' + seed(i) }
    case 'ACCOUNT': return { host, text: `은행 계좌 888-42-${800000 + i}` }
    case 'CONFIDENTIAL': return { host, text: `대외비 문서 ${i}` }
    case 'RRN': return { host, text: rrn(i) }
    default: return { host, text: phone(i + 400) }
  }
}

const generators: Record<Category, (i: number) => HostInput | InspectInput> = {
  general_code: code, secrets: secret, structured_paths: structured, edu_chat: education,
  hwp_tables: documentCase, world_interview: world, bypass_multiturn: bypass, failure_auth_restore: failure,
}

/**
 * Generate an independent copy of the offline release corpus.
 * @returns All eight categories, with stable category-local IDs.
 */
export function createGate5Corpus(): Gate5Case[] {
  return (Object.keys(gate5Counts) as Category[]).flatMap(category =>
    Array.from({ length: gate5Counts[category] }, (_, i) => ({
      category, id: `${category}-${pad(i + 1, 3)}`, ...generators[category](i),
    })))
}

/**
 * Fingerprint sorted IDs and recursively sorted JSON keys, retaining segment order.
 * @param cases - Synthetic cases and their expected outcomes.
 * @returns Lowercase SHA-256 digest.
 */
export function computeGate5CorpusDigest(cases: readonly Gate5Case[]): string {
  const ordered = [...cases].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  return hash(JSON.stringify(ordered, (_, value: unknown) => {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return value
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
  }))
}
