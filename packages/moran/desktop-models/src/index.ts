/**
 * MoRanCode Desktop 모델 프로바이더. `moran` 라우트에 MoRan 게이트웨이 어댑터를 올리고,
 * 첫 목록을 받으면 기본 모델을 한 번 `moran`으로 저장한다. 같은 자격 증명으로 계정 서비스 `moranAccount`도 올린다.
 * @module @morancode/desktop-models
 */
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-permission-presets'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type {} from '@deepseek-ai/dsh-user-approval'
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import { fileURLToPath } from 'node:url'
import { MoranAccount } from './account.ts'
import { defaultAlias, listedAliases } from './aliases.ts'
import { MORAN_PROVIDER, MoranAdapter } from './adapter.ts'
import { readAccountCredentialsSync, resolveMoranHome } from './credentials.ts'
import { fixtureModeAllowed } from './fixture-mode.ts'

export const name = 'moran-models'
export const inject = ['llm']

/** 성공한 목록을 다시 쓰는 시간. 선택기가 열릴 때마다 서버에 묻지 않을 만큼만. */
const CATALOG_TTL_MS = 30_000
/** 실패한 조회를 다시 쓰는 시간. */
const FAILURE_TTL_MS = 5_000
/** 목록을 다시 읽는 간격(다시 로그인·네트워크 회복을 따라간다). */
const REFRESH_INTERVAL_MS = 300_000
/** 로그에 붙이는 머리. */
const LOG_TAG = '[moran-models]'


export { MoranAccount, MoranAccountError } from './account.ts'
export type { MoranAccountClassroom, MoranAccountErrorCode, MoranAccountOptions, MoranAccountSnapshot } from './account.ts'

/**
 * `moran` 라우트와 계정 서비스 `moranAccount`를 올린다.
 * @param ctx - Host 플러그인 컨텍스트. 등록·서비스·타이머는 이 fiber와 함께 풀린다.
 */
export function apply(ctx: Context): void {
  const env = process.env
  const moranHome = resolveMoranHome(env)
  const fixture = fixtureModeAllowed(env, fileURLToPath(import.meta.url))
  if (env.MORAN_MODELS_FIXTURE === '1' && !fixture) console.warn(LOG_TAG, 'MORAN_MODELS_FIXTURE is ignored outside a development checkout')
  ctx.plugin(MoranAccount, { moranHome, runtimeHome: env.DSH_HOME })
  let defaultChecked = false
  const adapter = new MoranAdapter({
    moranHome,
    runtimeHome: env.DSH_HOME,
    fixture,
    catalogTtlMs: CATALOG_TTL_MS,
    failureTtlMs: FAILURE_TTL_MS,
    onModelsChanged: (models) => {
      ctx.emit('llm/models-updated', MORAN_PROVIDER)
      if (defaultChecked || models.length === 0) return
      defaultChecked = true
      void saveDefaultOnce(ctx, models.map(model => model.id))
    },
  })
  ctx.llm.registerAdapter([MORAN_PROVIDER], adapter)
  ctx.inject(['sandboxPolicy', 'agents'], (scope) => {
    const enforceStudentCeiling = (session: Session): void => {
      if (!isStudentAccount(moranHome, env)) return
      const currentCeiling = scope.sandboxPolicy.ceilingOf(session)
      const ceiling = currentCeiling === 'read-only' ? 'read-only' : 'workspace-write'
      if (currentCeiling !== ceiling) scope.sandboxPolicy.setCeiling(session, ceiling)
      const permissions = scope.get('permissionPresets')
      const resolved = scope.sandboxPolicy.resolve({ session })
      const approvalOverride = scope.get('approval')?.overrideOf(session)
      if (resolved.mode === 'danger-full-access' || approvalOverride === 'never') {
        if (permissions?.names.includes(ceiling)) permissions.set(session, ceiling)
        else session.append('approval/policy', { policy: 'ask' })
      }
    }
    scope.on('agent/created', ({ agent }) => { enforceStudentCeiling(agent.session) }, { prepend: true })
    for (const agent of scope.agents.list()) enforceStudentCeiling(agent.session)
  })
  ctx.effect(() => {
    const timer = setInterval(() => {
      adapter.listModels(MORAN_PROVIDER).catch(() => {
        // 실패는 어댑터가 목록 실패로 보관해 카탈로그에 안내로 드러난다. 여기서 더 할 일은 없다.
      })
    }, REFRESH_INTERVAL_MS)
    timer.unref()
    return () => { clearInterval(timer) }
  })
}

/**
 * 이번 실행이 학생 계정인지 확인한다. 환경 변수(`MORAN_ACCOUNT_ROLE=student`) 또는 자격 증명 파일의 `role: 'student'`를 따른다.
 * @param moranHome - MoRan 홈 경로.
 * @param env - 프로세스 환경 변수.
 * @returns 학생 계정이면 true.
 */
function isStudentAccount(moranHome: string, env: NodeJS.ProcessEnv): boolean {
  if (env.MORAN_ACCOUNT_ROLE === 'student') return true
  const read = readAccountCredentialsSync(moranHome, env.DSH_HOME)
  return read.kind === 'ok' && read.credentials.role === 'student'
}

/**
 * 저장된 기본 모델이 `moran`이 아니면 `basic`(없으면 `ultrafast`, 없으면 첫 것)으로 한 번 저장한다. 이미 `moran`이면(사용자가 고른 뒤) 두고 간다.
 * @param ctx - 플러그인 컨텍스트.
 * @param listed - 보이는 모델 id(정렬됨).
 */
async function saveDefaultOnce(ctx: Context, listed: readonly string[]): Promise<void> {
  const defaults = ctx.get('agentDefaultModel')
  if (defaults === undefined) return
  if (defaults.currentSelection().provider === MORAN_PROVIDER) return
  const model = defaultAlias(listedAliases(listed.map(alias => ({ alias, label: alias }))))
  /* v8 ignore next -- onModelsChanged passes a non-empty picker list, so a default alias always exists */
  if (model === undefined) return
  try {
    await defaults.saveSelection({ provider: MORAN_PROVIDER, model: model.alias })
  } catch (error) {
    console.warn(LOG_TAG, 'could not save the default model', error instanceof Error ? error.message : String(error))
    return
  }
  // 첫 카탈로그는 저장 전 기본값(다른 프로바이더)을 실었다. 클라이언트가 카탈로그를 다시 읽어 새 기본값을 받게 한다.
  ctx.emit('llm/models-updated', MORAN_PROVIDER)
}
