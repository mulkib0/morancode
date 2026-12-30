/**
 * 모델이 받는 요청에서 upstream 제품 이름을 MoRanCode로 바꾼다. 두 길을 쓴다.
 *
 * - 시스템 프롬프트 섹션(정체성 줄, 제작 모드 persona)은 `system-prompt/assemble` waterfall에서 text를 바꾼다.
 * - 샌드박스 정책 runtime context는 요청 직전 `refreshContext`가 등록된 provider를 다시 불러 waterfall 결과를
 *   덮으므로, 에이전트 범위에 같은 이름의 context를 등록해 전역 것을 가린다. 본문은 전역 provider의 글을 받아 치환한다.
 *
 * 기본 문구는 이제 MoRanCode 이름을 쓴다. 옛 기본 문구(DeepSeek Harness·DSH)가 와도 결과가 같도록 옛 문장도 계속 맞춘다.
 * 기본 문구가 바뀌면 그대로 지나가므로 `tests/prompt-identity.host.spec.ts`가 기본 원문으로 결과를 확인한다.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { AssembleContext } from '@deepseek-ai/dsh-system-prompt'

/** upstream이 정체성 줄을 등록하는 섹션 이름(`dsh-system-prompt`). */
const IDENTITY_SECTION = 'harness:identity'
/** 프리셋 persona가 들어오는 섹션 이름(`dsh-system-prompt`의 `PERSONA_PREFIX_SECTION`). Host에 실행 의존을 더하지 않게 값으로 적는다. */
const PERSONA_PREFIX_SECTION = 'deployment:persona-prefix'
/** upstream이 샌드박스 정책을 등록하는 runtime context 이름(`dsh-sandbox-policy`). */
const SANDBOX_POLICY_CONTEXT = 'sandbox:policy'

/** 섹션마다 바꿀 옛 문장. 사용자가 편집한 persona의 다른 글은 건드리지 않도록 문장 전체를 맞춘다. 새 기본 문장은 이미 같은 글이라 그대로 지나간다. */
const SECTION_REPLACEMENTS: Readonly<Record<string, readonly [from: string, to: string]>> = {
  [IDENTITY_SECTION]: ['You are an AI agent powered by DeepSeek Harness.', 'You are an AI agent powered by MoRanCode.'],
  [PERSONA_PREFIX_SECTION]: ['You help the user customize DeepSeek Harness itself.', 'You help the user customize MoRanCode itself.'],
}

/** 정책 문구에서 이름으로 쓰인 `MoRanCode `(옛 기본은 `DSH `). 뒤 낱말까지 맞춰 작업 폴더 경로 같은 값은 바꾸지 않는다. */
const POLICY_NAME = /\b(?:MoRanCode|DSH) (?=file (?:policy|sandbox)\b)/g

/**
 * 전역 샌드박스 정책 context의 글을 받아 이름을 뺀다.
 * @param ctx - systemPrompt가 있는 컨텍스트.
 * @param context - 조립 값. 범위를 빼고 넘겨 이 등록이 아니라 전역 provider가 풀리게 한다.
 * @returns 이름을 뺀 정책 글. 전역 등록이 없으면 빈 글(빈 context는 렌더에서 빠진다).
 */
function policyText(ctx: Context, context: AssembleContext): string {
  const { scope: _agentScope, ...unscoped } = context
  const source = ctx.systemPrompt.refreshContext(
    { sections: [], contexts: [{ name: SANDBOX_POLICY_CONTEXT, text: '' }], variables: {}, tools: [] },
    unscoped,
  )
  // 꼭 필요한(required) 다른 context도 채워 돌려주므로 이름으로 고른다.
  const policy = source.contexts.find(entry => entry.name === SANDBOX_POLICY_CONTEXT)
  /* v8 ignore next -- 전역에서 runtime context를 끄면 빠지지만, 그때는 이 provider도 불리지 않는다. */
  if (policy === undefined) return ''
  return policy.text.replace(POLICY_NAME, '')
}

/**
 * 섹션 치환 리스너와, 에이전트마다 샌드박스 정책 context를 가리는 등록을 올린다.
 * @param ctx - `systemPrompt`와 `agents`가 있는 컨텍스트. 에이전트나 이 fiber가 끝나면 등록도 풀린다.
 */
export function applyPromptIdentity(ctx: Context): void {
  ctx.on('system-prompt/assemble', async (_assembly, _context, next) => {
    const assembly = await next()
    return {
      ...assembly,
      sections: assembly.sections.map((section) => {
        const replacement = Object.hasOwn(SECTION_REPLACEMENTS, section.name) ? SECTION_REPLACEMENTS[section.name] : undefined
        return replacement === undefined ? section : { ...section, text: section.text.replace(replacement[0], () => replacement[1]) }
      }),
    }
  })

  const shadows = new Map<Agent, () => void>()
  const shadow = (agent: Agent): void => {
    shadows.set(agent, agent.ctx.systemPrompt.context({
      name: SANDBOX_POLICY_CONTEXT,
      order: ctx.systemPrompt.getContextOrder('SANDBOX_POLICY'),
      text: context => policyText(ctx, context),
    }))
  }
  ctx.on('agent/created', ({ agent }) => { shadow(agent) })
  ctx.on('agent/disposed', ({ agent }) => { shadows.delete(agent) })
  ctx.effect(() => () => {
    for (const dispose of shadows.values()) dispose()
    shadows.clear()
  }, 'moran-brand.promptIdentity')
  for (const agent of ctx.agents.list()) shadow(agent)
}
