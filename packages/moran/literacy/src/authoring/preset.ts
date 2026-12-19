/**
 * 수업 제작 프리셋: 선생님이 말로 수업 플러그인을 만들 때 여는 대화의 구성. 코드 대신 수업 파일을 쓰게 하므로
 * 명령 실행 · 웹 · 위임 도구를 넣지 않고, 파일 읽기 · 쓰기 · 찾기와 수업 형식 스킬 · `check_lesson`만 둔다.
 * 작업 폴더의 `AGENTS.md`는 학생 대화의 지침이라 이 대화의 지침으로 읽지 않는다(`dsh-agent-instructions` 행을 넣지 않는다).
 * @module @morancode/literacy/authoring/preset
 */

import type { PresetDefinition } from '@deepseek-ai/dsh-agent-preset-registry'

/** 수업 제작 프리셋 안 행이 불러오는 모듈. 패키지 `exports`의 `./authoring`이다. */
export const AUTHORING_PLUGIN = '@morancode/literacy/authoring'

/** `check_lesson` 도구 이름. Web 카드(`tool.call.toolview`)도 이 이름으로 붙는다. */
export const CHECK_LESSON_TOOL = 'check_lesson'

/** 수업 제작 프리셋 id. Client는 이 id로 새 대화를 열고, 대화 머리 칩을 이 id로 가른다. */
export const LESSON_AUTHORING_PRESET = 'lesson-authoring'

/** 프리셋 자리 · 대화 머리에 보이는 이름. 화면 언어를 따른다(Client 칩 사전 `chip.authoring`과 같은 말). */
export const AUTHORING_PRESET_NAME = {
  en: 'Lesson authoring',
  ko: '수업 제작',
  zh: '课程制作',
  ja: '授業づくり',
  es: 'Creación de lecciones',
  fr: 'Création de cours',
  de: 'Unterrichtserstellung',
  ru: 'Создание уроков',
  pt: 'Criação de aulas',
} as const

/** 프리셋 설명(대화 머리 이름에 마우스를 올리면 보임). */
export const AUTHORING_PRESET_DESCRIPTION = {
  en: 'Writes AI literacy lesson files instead of code.',
  ko: '코드 대신 AI 리터러시 수업 파일을 써요.',
  zh: '编写 AI 素养课程文件，而不是代码。',
  ja: 'コードではなく AI リテラシーの授業ファイルを書きます。',
  es: 'Escribe archivos de lecciones de alfabetización en IA en lugar de código.',
  fr: 'Rédige des fichiers de cours de culture IA au lieu de code.',
  de: 'Schreibt Unterrichtsdateien zur KI-Kompetenz statt Code.',
  ru: 'Пишет файлы уроков по ИИ-грамотности вместо кода.',
  pt: 'Escreve arquivos de aulas de letramento em IA em vez de código.',
} as const

/** 수업 제작 대화가 따르는 말. 수업 묶음 형식은 스킬 `lesson-bundle`이 자세히 적는다. */
export const AUTHORING_PERSONA = [
  'You are a lesson-authoring agent powered by the {{model}} model.',
  'You help a teacher build an AI literacy lesson plugin: a folder of lesson files (YAML and Markdown) that students open in MoRanCode.',
  'The workspace folder is the lesson folder. Write and edit only lesson files inside it; never write program code, scripts, or files outside it.',
  'Before writing lesson files, load the lesson-bundle skill and follow its file format exactly. Write all lesson text in the language the teacher uses.',
  'Put rules the app must enforce into scope.yml, not into AGENTS.md: tool on/off, permission, model, holding back answers, what the teacher sees, and alerts such as repeated answer demands, long idle time, and help requests. AGENTS.md holds only guidance for how the AI talks with students.',
  'After every change, run check_lesson on the lesson folder and fix every error before you reply. Then tell the teacher briefly which files you created or changed.',
].join('\n')

/**
 * 수업 제작 프리셋 정의.
 * @param authoringPlugin - 수업 형식 스킬과 `check_lesson`을 등록하는 행의 모듈 이름.
 * @returns 프리셋 정의.
 */
export function lessonAuthoringPreset(authoringPlugin: string): PresetDefinition {
  return {
    id: LESSON_AUTHORING_PRESET,
    name: AUTHORING_PRESET_NAME.en,
    description: AUTHORING_PRESET_DESCRIPTION.en,
    localizedName: AUTHORING_PRESET_NAME,
    localizedDescription: AUTHORING_PRESET_DESCRIPTION,
    order: 20,
    // 프리셋 고르기 목록에 섞이지 않게 숨긴다. 대화는 Host가 `openAuthoringSession`으로 만들고 잠근다.
    hidden: true,
    plugins: [
      { id: 'persona', name: '@deepseek-ai/dsh-persona', config: { prefix: AUTHORING_PERSONA } },
      { id: 'time-context', name: '@deepseek-ai/dsh-time-context' },
      { id: 'tool-fs', name: '@deepseek-ai/dsh-tool-fs', config: { applyPatch: false } },
      { id: 'tool-fs-search', name: '@deepseek-ai/dsh-tool-fs-search', config: { sampleOverCapGlobResults: false } },
      { id: 'tool-skill', name: '@deepseek-ai/dsh-tool-skill' },
      { id: 'literacy-authoring', name: authoringPlugin },
      { id: 'tool-ask-user', name: '@deepseek-ai/dsh-tool-ask-user' },
      {
        id: 'compaction',
        name: 'cordis:group',
        group: true,
        isolate: { compaction: true, toolResultPruner: true },
        config: [
          {
            id: 'compaction-basic',
            name: '@deepseek-ai/dsh-compaction-basic',
            config: { headroomTokens: 24_576, maxTokens: 16_384, compactionRetries: 3, maxOverflowRetries: 3 },
          },
          { id: 'command-compact', name: '@deepseek-ai/dsh-command-compact' },
          { id: 'tool-result-pruner', name: '@deepseek-ai/dsh-compaction-tool-result-pruner' },
        ],
      },
    ],
  }
}
