/**
 * 튜토리얼이 화면 조각에 넘기는 값과 동작의 모양. 마을 탐험(광장 위 안내)과 나란히 실습(대화 화면의 안내 카드·머리줄·예시 판),
 * 사이드바, 대화상자가 모두 같은 저장소 하나와 같은 동작 묶음을 받는다.
 */
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: pulls the conversation and right-sidebar SlotMap entries.
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { StepKey } from './course.ts'
import type { AskPhase, TutorialMode, TutorialState } from './state.ts'
import type { TutorialLive } from './talk.ts'

/** 튜토리얼 대화상자: 전체 여정, 힌트, 완료 기준, 초기화 확인, 장 돌아보기. */
export type TutorialDialogKind = 'journey' | 'hint' | 'check' | 'reset' | 'end'

/** 화면 조각이 읽는 저장소: 저장되는 진행 상태(`tutorial`)와 저장되지 않는 지금 형편(`live`). */
// 주입 값의 hooks 칸은 색인 서명이 있는 모양이어야 해서 interface가 아니라 type으로 둔다.
export type TutorialHooks = {
  readonly tutorial: ObservableSnapshot<TutorialState>
  readonly live: ObservableSnapshot<TutorialLive>
}

/** 화면 조각이 부르는 동작. */
export interface TutorialActions {
  /** 시작하거나 이어 간다(마을 화면으로 간다). */
  readonly start: () => void
  /** 잠시 멈춘다(평소 화면으로 돌아간다). */
  readonly pause: () => void
  /** 건너뛴다. */
  readonly skip: () => void
  /** 처음부터 다시 한다. */
  readonly reset: () => void
  /** 상단 두 칸: 마을 탐험, 나란히 실습. */
  readonly setMode: (mode: TutorialMode) => void
  /** 목적지 건물로 걸어간다(모모의 단추, 가장자리 안내). */
  readonly goToSite: () => void
  /** 실습 화면으로 들어가 실습 대화를 연다(장을 마친 뒤면 돌아보기를 연다). */
  readonly enterStudio: () => void
  /** 마을의 모모 안내창을 접거나 편다. */
  readonly foldTalk: (folded: boolean) => void
  /** 대화상자를 연다. */
  readonly openDialog: (kind: TutorialDialogKind) => void
  /** 걸음으로 옮긴다(전체 여정, 이전 걸음). */
  readonly jump: (index: number) => void
  /** 사이드바의 장 한 줄: 지금 장이면 실습으로, 다른 장이면 그 장의 안 끝낸 첫 걸음으로 마을에서 시작한다. */
  readonly openChapter: (chapter: number) => void
  /** 첫 프롬프트의 단계를 바꾼다. */
  readonly setAskPhase: (phase: AskPhase) => void
  /** 실습 대화의 입력창에 초점을 준다(커서는 입력창이 쥔 마지막 자리로 간다). */
  readonly focusInput: () => void
  /** 쓰던 문장과 커서를 남긴다. */
  readonly saveDraft: (key: StepKey, draft: string, caret?: readonly [number, number]) => void
  /** 입력창이 보내기에 들어갔다: 보낸 글을 기다리는 요청으로 남긴다. */
  readonly noteSubmitted: (key: StepKey, text: string) => void
  /** 실습 앱을 미리보기로 연다. */
  readonly openApp: () => void
  /** 실습 앱을 OS 기본 브라우저로 연다(미리보기가 스크립트를 실행하지 않을 때). */
  readonly openInBrowser: () => void
  /** 직접 확인한 걸음을 끝낸다(눌러 봤어요, 준비했어요). */
  readonly confirmStep: () => void
  /** 실습 앱을 내 전시관에 건다. */
  readonly exhibit: () => void
  /** 막힌 까닭 표시를 걷는다(보낸 문장을 다시 넣은 뒤). */
  readonly clearTrouble: () => void
  /** 장 돌아보기에서 다음 장으로(마을로 돌아가 다음 목적지로 금빛 길을 잇는다). */
  readonly nextChapter: () => void
  /** 전시관을 연다. */
  readonly openGallery: () => void
}

/** 튜토리얼 화면 조각이 공통으로 받는 값. */
export interface TutorialInjected extends TutorialActions {
  readonly hooks: TutorialHooks
}

/** 열린 튜토리얼 대화상자까지 받는 값. */
export interface TutorialDialogInjected extends TutorialActions {
  readonly hooks: TutorialHooks & { readonly tutorialDialog: ObservableSnapshot<TutorialDialogKind | null> }
  readonly closeDialog: () => void
}

/** `conversation.input.dock` 자리 안내 카드의 props. */
export type CoachProps =
  PropsRuntime<'conversation.input.dock'>
  & InjectFace<TutorialInjected>
  & PropsLocale<'moran-world'>

/** `conversation.session.header.below` 자리 장 머리줄의 props. */
export type LessonHeadProps =
  PropsRuntime<'conversation.session.header.below'>
  & InjectFace<TutorialInjected>
  & PropsLocale<'moran-world'>

/** `conversation.start.body` 자리 장소 그림의 props. */
export type LessonStartProps =
  PropsRuntime<'conversation.start.body'>
  & InjectFace<TutorialInjected>
  & PropsLocale<'moran-world'>

/** `sidebar.right.pane.tab` 자리 예시 판의 props. */
export type ExamplePaneProps =
  PropsRuntime<'sidebar.right.pane.tab'>
  & InjectFace<TutorialInjected>
  & PropsLocale<'moran-world'>

/** `shell.overlay` 자리 튜토리얼 대화상자의 props. */
export type TutorialDialogProps =
  PropsRuntime<'shell.overlay'>
  & InjectFace<TutorialDialogInjected>
  & PropsLocale<'moran-world'>

/** `sidebar.extra` 자리 튜토리얼 섹션의 props. */
export type TutorialGuideProps =
  PropsRuntime<'sidebar.extra'>
  & InjectFace<TutorialInjected>
  & PropsLocale<'moran-world'>
