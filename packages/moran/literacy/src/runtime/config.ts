/**
 * cordis.yml 행 `moran-literacy`의 `config.runtime`과, 비운 칸의 기본값을 정하는 `resolveRuntimeSpec`.
 * @module @morancode/literacy/runtime/config
 */

import z from '@deepseek-ai/schemastery'
import type { LiteracySpec } from '../config.ts'
import type { LessonRuntimeSpec } from './runtime.ts'

/** 수업 대화 런타임 설정. 모든 칸은 비울 수 있다. */
export interface RuntimeConfig {
  /** 수업 모델 제공자 id. 비우면 `moran`(`@morancode/desktop-models`). */
  modelProvider?: string
  /**
   * 학교가 고른 모델 목록. 수업의 `scope.yml` `model`은 이 안에 있어야 대화를 연다.
   * 비우거나 빈 목록이면 모델 선택기에 올리는 MoRan 별칭(`ultrafast`, `superfast`, `basic`, `deep`, `superdeep`; desktop-models `PICKER_ALIASES`).
   */
  allowedModels?: string[]
  /** 수업 프리셋 범위 플러그인의 Loader 이름. 비우면 `@morancode/literacy/lesson-scope`. 시험 조립은 파일 URL을 준다. */
  scopePlugin?: string
  /** 기본 규칙 감지기(한국어 · 영어)를 올릴지. 비우면 올린다. 끄면 다른 플러그인이 감지기를 등록해야 위험 신호를 잡는다. */
  builtinDetector?: boolean
}

/** `RuntimeConfig`의 schemastery 검증기. */
export const RuntimeConfig: z<RuntimeConfig> = z.object({
  modelProvider: z.string().description('Provider id of lesson models.'),
  allowedModels: z.array(z.string()).description('Models a lesson may lock to.'),
  scopePlugin: z.string().description('Loader name of the lesson-scope plugin row.'),
  builtinDetector: z.boolean().description('Mount the built-in Korean and English alert rules.'),
})

/** 모델 선택기에 올리는 MoRan 별칭(desktop-models `PICKER_ALIASES`와 같은 목록). */
const DEFAULT_ALLOWED_MODELS: readonly string[] = ['ultrafast', 'superfast', 'basic', 'deep', 'superdeep']

/**
 * 비운 칸의 기본값을 정한다.
 * @param config - 검증한 `config.runtime`.
 * @param spec - 푼 literacy 설정(루트).
 * @param platform - 명령 실행 도구를 고를 플랫폼.
 * @returns 푼 런타임 설정.
 */
export function resolveRuntimeSpec(config: RuntimeConfig, spec: LiteracySpec, platform: NodeJS.Platform): LessonRuntimeSpec {
  return {
    lessonsRoot: spec.lessonsRoot,
    studentLessonsRoot: spec.studentLessonsRoot,
    scopePlugin: config.scopePlugin ?? '@morancode/literacy/lesson-scope',
    modelProvider: config.modelProvider ?? 'moran',
    allowedModels: config.allowedModels === undefined || config.allowedModels.length === 0 ? DEFAULT_ALLOWED_MODELS : config.allowedModels,
    builtinDetector: config.builtinDetector ?? true,
    platform,
  }
}
