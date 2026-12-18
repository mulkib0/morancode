/**
 * cordis.yml에서 바꿀 수 있는 설정과, 비운 칸의 기본값을 정하는 `resolveLiteracySpec` 단계.
 * 기본값은 여기서만 정하고, 서비스는 푼 값(`LiteracySpec`)만 읽는다.
 * @module @morancode/literacy/config
 */

import { existsSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import z from '@deepseek-ai/schemastery'
import { BridgeConfig } from './bridge/config.ts'
import { DeployConfig } from './deploy/config.ts'
import { CheckConfig } from './check/config.ts'
import { RuntimeConfig } from './runtime/config.ts'
import type { LiteracyRole } from './model.ts'

/** cordis.yml 행 `moran-literacy`의 `config`. 모든 칸은 비울 수 있다. */
export interface Config {
  /** 선생님 수업 묶음 루트(절대 경로). 비우면 `<문서>/MoRanCode/lesson-plugins`. */
  lessonsRoot?: string
  /** 학생 수업 폴더 루트(절대 경로). 비우면 `<문서>/MoRanCode/lessons`. */
  studentLessonsRoot?: string
  /** `credentials.json`이 있는 MoRan 홈(절대 경로). 비우면 `MORAN_HOME` > `QWEN_HOME` > `~/.moran`. */
  moranHome?: string
  /** 개발 · 시험용: 계정 역할 대신 쓸 역할. 출하 레이어에는 두지 않는다. */
  roleOverride?: LiteracyRole
  /** 수업 대화 런타임 설정(R1-runtime). */
  runtime?: RuntimeConfig
  /** 반 수업 대화 다리 설정(B1-class-bridge). */
  bridge?: BridgeConfig
  /** 반 배포 · 받기(교시 표). */
  deploy?: DeployConfig
  /** 수업 점검 설정(U3-test-check). */
  check?: CheckConfig
}

/** `Config`의 schemastery 검증기. */
export const Config: z<Config> = z.object({
  lessonsRoot: z.string().description('Absolute folder holding teacher lesson plugins.'),
  studentLessonsRoot: z.string().description('Absolute folder holding student lesson folders.'),
  moranHome: z.string().description('Absolute MoRan home that holds credentials.json.'),
  roleOverride: z.union(['teacher', 'student'] as const).description('Development only: role used instead of the account role.'),
  runtime: RuntimeConfig.description('Lesson conversation runtime.'),
  bridge: BridgeConfig.description('Class lesson conversation bridge (relay sync).'),
  deploy: DeployConfig.description('Class deployment and receiving (school period times).'),
  check: CheckConfig.description('Lesson review before deployment.'),
})

/** 기본값을 모두 푼 설정. */
export interface LiteracySpec {
  /** 선생님 수업 묶음 루트. */
  readonly lessonsRoot: string
  /** 학생 수업 폴더 루트. */
  readonly studentLessonsRoot: string
  /** 계정 역할을 읽는 `credentials.json` 경로. */
  readonly credentialsPath: string
  /** 계정 역할 대신 쓸 역할. 없으면 계정을 따른다. */
  readonly roleOverride?: LiteracyRole
}

/** 기본값을 정하는 데 읽는 환경 변수. */
export type LiteracyEnv = Readonly<Record<string, string | undefined>>

/**
 * 비운 칸의 기본값을 정한다. 문서 폴더는 `MORAN_DOCUMENTS_DIR`(Desktop이 OS 문서 폴더를, 격리 실행이 자기 폴더를 넣는다)이 있으면 그것,
 * 없으면 `<홈>/Documents`. 루트가 아직 없고 옛 자리(`MORAN_LEGACY_DOCUMENTS_DIR`, 1.0.107까지 쓰던 `<홈>/Documents`)에 있으면 옛 자리를 계속 쓴다.
 * @param config - 검증한 설정.
 * @param env - 환경 변수.
 * @param home - 사용자 홈. 기본은 `os.homedir()`.
 * @returns 푼 설정.
 * @throws `TypeError` 설정한 경로가 절대 경로가 아닐 때(불러올 때 바로 드러난다).
 */
export function resolveLiteracySpec(config: Config, env: LiteracyEnv, home: string = homedir()): LiteracySpec {
  for (const key of ['lessonsRoot', 'studentLessonsRoot', 'moranHome'] as const) {
    const value = config[key]
    if (value !== undefined && !isAbsolute(value)) throw new TypeError(`moran-literacy: config.${key} must be an absolute path, got ${JSON.stringify(value)}`)
  }
  const documents = env.MORAN_DOCUMENTS_DIR || join(home, 'Documents')
  const legacy = env.MORAN_LEGACY_DOCUMENTS_DIR
  const rootOf = (name: string): string => {
    const root = join(documents, 'MoRanCode', name)
    if (!legacy || existsSync(root)) return root
    const legacyRoot = join(legacy, 'MoRanCode', name)
    return existsSync(legacyRoot) ? legacyRoot : root
  }
  const moranHome = config.moranHome ?? moranHomeOf(env, home)
  return {
    lessonsRoot: config.lessonsRoot ?? rootOf('lesson-plugins'),
    studentLessonsRoot: config.studentLessonsRoot ?? rootOf('lessons'),
    credentialsPath: join(moranHome, 'credentials.json'),
    ...config.roleOverride === undefined ? {} : { roleOverride: config.roleOverride },
  }
}

/**
 * 수업 루트 두 곳을 심볼릭 링크를 푼 실제 경로로 바꾼다. 대화 작업 폴더는 실제 경로(macOS `/var` → `/private/var`)로 기록되므로,
 * 루트를 같은 꼴로 두어야 Client가 작업 폴더를 루트와 견줘 수업을 찾는다. 아직 없는 폴더는 가장 가까운 있는 조상을 풀고 나머지를 잇는다.
 * @param spec - `resolveLiteracySpec`이 푼 설정.
 * @returns 루트를 실제 경로로 바꾼 설정.
 */
export function canonicalLessonRoots(spec: LiteracySpec): LiteracySpec {
  return { ...spec, lessonsRoot: realPathOf(spec.lessonsRoot), studentLessonsRoot: realPathOf(spec.studentLessonsRoot) }
}

function realPathOf(path: string): string {
  const missing: string[] = []
  let base = path
  while (!existsSync(base)) {
    missing.unshift(basename(base))
    base = dirname(base)
  }
  return join(realpathSync.native(base), ...missing)
}

/** `@morancode/desktop-models`의 `resolveMoranHome`과 같은 순서: `MORAN_HOME` > `QWEN_HOME` > `~/.moran`. `~`로 시작하면 홈으로 푼다. */
function moranHomeOf(env: LiteracyEnv, home: string): string {
  const configured = env.MORAN_HOME || env.QWEN_HOME
  if (!configured) return join(home, '.moran')
  if (configured === '~' || configured.startsWith('~/') || configured.startsWith('~\\')) return join(home, configured.slice(1))
  return configured
}
