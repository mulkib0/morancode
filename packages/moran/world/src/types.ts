/**
 * `@morancode/world`의 Host와 Client가 Remote로 주고받는 값. Remote 메서드의 인자·반환 타입은 여기서 내놓는다.
 */

/** 튜토리얼 대화의 지금 걸음을 Host에 알리는 요청. */
export interface TutorialStepRequest {
  /** 튜토리얼 실습 대화. 이 대화에만 튜토리얼 지침이 붙는다. */
  readonly sessionId: string
  /** 지금 걸음 id. null이면 이 대화에서 튜토리얼 지침을 거둔다(멈춤·건너뛰기·초기화). */
  readonly step: string | null
  /** 실습 앱 파일(절대 경로). 아직 없으면 null. */
  readonly appPath: string | null
}
