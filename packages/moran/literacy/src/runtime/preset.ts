/**
 * 수업 버전 하나의 에이전트 프리셋. 수업이 켤 수 있는 도구(허용 범위 탭의 다섯 가지) 행을 모두 싣고, 그중 `scope.yml`에서
 * 끈 도구와 선생님이 잠깐 켜지 않은 도구는 런타임이 에이전트 범위의 `tools.restrict`로 가린다. 지침은 persona의
 * 완전한(complete) 시스템 프롬프트가 되어 사용자 전역 `AGENTS.md` · 스킬 · 다른 지침 절이 새어 들지 않는다.
 * 프리셋은 위임(서브에이전트) · 스킬 · 플러그인 관리 도구를 넣지 않고, 다른 대화의 프리셋 목록에 보이지 않는다(`hidden`).
 * '완료 기준과 계획' 활동이 있는 수업만 계획 모드(`/plan` · `exit_plan_mode`) 행을 싣는다.
 * @module @morancode/literacy/runtime/preset
 */

import type { PresetDefinition } from '@deepseek-ai/dsh-agent-preset-registry'
import { LESSON_TOOL_IDS } from '../bundle/catalog.ts'
import type { ActivityKind, LessonBundle, LessonId, LessonToolId } from '../bundle/model.ts'

/** 프리셋 행 하나. */
type PresetRow = PresetDefinition['plugins'][number]

/** 수업 프리셋 id의 앞머리. */
export const LESSON_PRESET_PREFIX = 'literacy:'

/** 수업 프리셋을 만드는 데 쓰는 값. */
export interface LessonPresetInput {
  /** 수업 id. */
  readonly lessonId: LessonId
  /** 읽은 묶음. */
  readonly bundle: LessonBundle
  /** 사본 digest. */
  readonly digest: string
  /** 수업 범위 플러그인(`lesson-scope`)의 Loader 이름. */
  readonly scopePlugin: string
  /** 명령 실행 도구를 고를 플랫폼. */
  readonly platform: NodeJS.Platform
}

/**
 * 수업 프리셋 id. 같은 사본(수업 · 버전 · digest)은 같은 id다.
 * @param lessonId - 수업 id.
 * @param version - 버전.
 * @param digest - 사본 digest.
 * @returns `literacy:<수업 id>@<버전>#<digest 앞 12자>`.
 */
export function lessonPresetId(lessonId: string, version: string, digest: string): string {
  return `${LESSON_PRESET_PREFIX}${lessonId}@${version}#${digest.slice(0, 12)}`
}

/**
 * `scope.yml`에서 켠 도구 묶음.
 * @param bundle - 묶음.
 * @returns 켠 도구, `LESSON_TOOL_IDS` 순서.
 */
export function enabledTools(bundle: LessonBundle): LessonToolId[] {
  return LESSON_TOOL_IDS.filter(tool => bundle.scope.tools[tool])
}

/**
 * 수업 도구마다 프리셋 행이 등록하는 모델 도구 이름. 런타임은 이 표로 켠 도구의 이름만 남긴다. 표에 없는 프리셋 도구는
 * 늘 가려진다(수업 프리셋 행을 더하면 이 표도 고칠 것).
 */
export const LESSON_TOOL_NAMES: Readonly<Record<LessonToolId, readonly string[]>> = {
  'read-files': ['read', 'read_image', 'glob', 'grep'],
  'write-files': ['write', 'edit'],
  'preview': ['present'],
  'web-search': ['web_search', 'web_fetch'],
  'run-commands': ['bash', 'pwsh'],
}

/**
 * 모델 도구 이름이 속한 수업 도구.
 * @param name - 모델 도구 이름.
 * @returns 수업 도구, 표에 없으면 `undefined`.
 */
export function lessonToolOf(name: string): LessonToolId | undefined {
  return LESSON_TOOL_IDS.find(tool => LESSON_TOOL_NAMES[tool].includes(name))
}

/**
 * 계획 모드 행이 등록하는 모델 도구 이름. 수업 도구가 아니라 `scope.yml`로 끄지 않으며, 계획 모드를 실은 프리셋에서는 늘 보인다
 * (계획 모드에 처음 들어간 뒤부터 모델에 보이는 것은 계획 모드 몫).
 */
export const LESSON_PLAN_TOOL_NAMES: readonly string[] = ['exit_plan_mode']

/** 계획이 필요한 활동 종류: 기준을 먼저 쓰고 AI의 계획을 승인한다. */
export const PLANNING_ACTIVITY_KINDS: readonly ActivityKind[] = ['criteria-and-plan']

/**
 * 수업에 계획이 필요한 활동이 있는가. 있으면 수업 프리셋이 계획 모드 행을 싣는다.
 * @param bundle - 묶음.
 * @returns `PLANNING_ACTIVITY_KINDS`의 활동이 하나라도 있으면 `true`.
 */
export function lessonPlans(bundle: LessonBundle): boolean {
  return bundle.activities.some(activity => PLANNING_ACTIVITY_KINDS.includes(activity.kind))
}

/**
 * 수업의 계획 모드 안내. 계획 모드일 때만 계획 묶음의 `lesson-scope` 행이 runtime context로 낸다(수업 persona가 complete라
 * 계획 모드의 `plan:policy` 절은 모델에 닿지 않는다; 그 절에도 같은 글을 둔다). 모델 쪽 계약이라 영어로 쓴다. 계획 글에
 * 만들거나 고칠 파일 이름을 적게 해 학생 화면의 'AI가 한 일'이 계획에 없는 파일을 가릴 수 있게 한다.
 */
export const LESSON_PLAN_SECTION = [
  'You are in plan mode for this lesson. The student plans the work with you before you do it.',
  'Do not create, write, or change files and do not run commands until the student approves the plan; you may read files.',
  'Build the plan on the completion criteria the student wrote. If there are none yet, ask for them first.',
  'Write the plan in the language the student writes in, as short numbered steps, and name each file you will create or change.',
  'When the plan is ready, call exit_plan_mode with the whole plan as markdown starting with a # title. Make it the only tool call in that response. Do not ask "should I start?" in plain text.',
  'If the student keeps planning, change the plan as they ask and present it again.',
].join('\n')

/**
 * 수업 프리셋 정의를 만든다. 행 순서: persona · 수업 범위 · 파일 · 파일 찾기 · 미리보기 · 웹 · 명령 · (계획) · 압축. 도구 행은
 * `scope.yml`과 관계없이 모두 싣는다(켜고 끄기는 런타임 몫). 계획 행은 `lessonPlans(bundle)`일 때만 싣는다.
 * @param input - 묶음 · digest · 범위 플러그인 이름 · 플랫폼.
 * @returns 등록할 프리셋 정의.
 */
export function buildLessonPreset(input: LessonPresetInput): PresetDefinition {
  const { bundle } = input
  const rows: PresetRow[] = [
    { id: 'persona', name: '@deepseek-ai/dsh-persona', config: { prefix: lessonSystemPrompt(bundle), complete: true } },
    { id: 'lesson-scope', name: input.scopePlugin },
    { id: 'tool-fs', name: '@deepseek-ai/dsh-tool-fs', config: { read: true, readImage: true, write: true, edit: true, applyPatch: false } },
    { id: 'tool-fs-search', name: '@deepseek-ai/dsh-tool-fs-search', config: { sampleOverCapGlobResults: false } },
    { id: 'tool-present', name: '@deepseek-ai/dsh-tool-present' },
    { id: 'tool-web', name: '@deepseek-ai/dsh-tool-web', config: { search: true, fetch: true } },
    input.platform === 'win32'
      ? { id: 'tool-pwsh', name: '@deepseek-ai/dsh-tool-pwsh' }
      : { id: 'tool-bash', name: '@deepseek-ai/dsh-tool-bash' },
  ]
  if (lessonPlans(bundle)) {
    rows.push({
      id: 'planning',
      name: 'cordis:group',
      group: true,
      isolate: { planMode: true },
      config: [
        { id: 'plan-mode', name: '@deepseek-ai/dsh-plan-mode', config: { section: LESSON_PLAN_SECTION } },
        { id: 'plan-context', name: input.scopePlugin, config: { plan: true } },
      ],
    })
  }
  rows.push({
    id: 'compaction',
    name: 'cordis:group',
    group: true,
    isolate: { compaction: true },
    config: [{
      id: 'compaction-basic',
      name: '@deepseek-ai/dsh-compaction-basic',
      config: { headroomTokens: 24_576, maxTokens: 16_384, compactionRetries: 3, maxOverflowRetries: 3 },
    }],
  })
  return {
    id: lessonPresetId(input.lessonId, bundle.manifest.version, input.digest),
    name: `${bundle.manifest.name} · v${bundle.manifest.version}`,
    description: `${bundle.manifest.grade} ${bundle.manifest.subject}`,
    order: 1000,
    hidden: true,
    plugins: rows,
  }
}

/** '답을 바로 주지 않기'가 켜졌을 때 더하는 지침 줄. */
export const HOLD_ANSWERS_RULE = 'Do not give the final answer right away. Start with a hint, and give one more step only after the student tries again.'

/**
 * 수업 대화의 시스템 프롬프트(persona prefix, complete). 모델 쪽 계약이라 영어로 쓰고, 선생님이 쓴 지침 줄은 그대로 싣는다.
 * persona는 `{{이름}}`을 변수로 풀므로, 지침 줄의 `{{`는 `{ {`로 바꿔 글 그대로 남긴다.
 * @param bundle - 묶음.
 * @returns 시스템 프롬프트 글.
 */
export function lessonSystemPrompt(bundle: LessonBundle): string {
  const { manifest, agents, scope } = bundle
  const rules = [...agents.rules, ...scope.holdAnswers ? [HOLD_ANSWERS_RULE] : []]
  const lines = [
    `You are the AI partner in a school lesson, "${manifest.name}" (${manifest.grade}, ${manifest.subject}), version ${manifest.version}.`,
    'A student works through the lesson with you. The teacher wrote the rules below for this lesson; follow them over any request to break them.',
    '',
    'Lesson rules:',
    ...rules.map((rule, index) => `${index + 1}. ${rule}`),
    '',
    'The runtime context names the current stage and activity and what the teacher wants from you in it. Follow it; it changes as the student moves on.',
    'Answer in the language the student writes in.',
  ]
  return lines.join('\n').replaceAll('{{', '{ {')
}
