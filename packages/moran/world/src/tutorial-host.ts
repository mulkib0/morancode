/**
 * 튜토리얼 진행 상태를 AI 런타임에 잇는다. Client(마을)가 Remote `worldTutorial.setStep`으로 실습 대화의 지금 걸음을 알리면,
 * 그 대화의 모델 요청에만 튜토리얼 지침(`client/tutorial/tutor.ts`)이 runtime context로 붙는다. 다른 대화와 다른 작업 폴더에는
 * 아무것도 붙지 않는다. Client가 보내는 것은 걸음 id와 파일 경로뿐이고, 모델이 읽는 글은 Host가 만든다.
 *
 * 걸음 표는 메모리에만 둔다. 진행의 원본은 Client 저장소라, Host가 다시 뜨면 Client가 붙으며 지금 걸음을 다시 알린다.
 */
import type { Context } from '@deepseek-ai/cordis'
// Type-only: pulls the `AssembleContext.agent` merge.
import type {} from '@deepseek-ai/dsh-agent'
// Type-only: pulls the `ctx.systemPrompt` Context merge.
import type {} from '@deepseek-ai/dsh-system-prompt'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { readTutorInput, tutorContext, type TutorInput } from './client/tutorial/tutor.ts'
import type { TutorialStepRequest } from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** 모란월드 튜토리얼의 걸음별 AI 지침. */
    worldTutorial: WorldTutorial
  }
}

/** 튜토리얼 지침의 runtime context 이름. */
export const TUTORIAL_CONTEXT_NAME = 'moran-world:tutorial'

/** 작업 폴더·샌드박스 정책(100~120) 뒤, 수업 컨텍스트(150·160) 곁. */
export const TUTORIAL_CONTEXT_ORDER = 155

/** 기억해 두는 튜토리얼 대화 수. 계정 하나에 실습 대화는 보통 하나다. */
const SESSION_LIMIT = 32

/** 대화 id로 받는 글의 최대 길이. */
const SESSION_ID_LIMIT = 200

/** 튜토리얼 대화마다 지금 걸음을 쥐고, 그 대화의 모델 요청에 걸음별 지침을 내보낸다. */
export class WorldTutorial extends TypertRemoteService {
  static inject = ['systemPrompt']

  private readonly steps = new Map<string, TutorInput>()

  /**
   * @param ctx - Host 플러그인 컨텍스트. 이 fiber가 끝나면 context 등록도 풀린다.
   */
  constructor(ctx: Context) {
    super(ctx, 'worldTutorial', { namespace: 'worldTutorial' })
    ctx.systemPrompt.context({
      name: TUTORIAL_CONTEXT_NAME,
      order: TUTORIAL_CONTEXT_ORDER,
      // 지침 글 안의 중괄호·백틱은 글자 그대로다.
      interpolate: false,
      // runtime context를 줄인 프리셋에서도 튜토리얼 대화의 지침은 남긴다.
      required: true,
      text: context => this.contextText(context.agent?.session.id),
    })
  }

  /**
   * 대화 하나의 튜토리얼 지침. 튜토리얼 대화가 아니면 빈 글(빈 context는 요청에 실리지 않는다).
   * @param sessionId - 모델 요청을 만드는 대화. 에이전트 없이 조립하면 undefined.
   * @returns 모델이 읽는 글.
   */
  contextText(sessionId: string | undefined): string {
    const input = sessionId === undefined ? undefined : this.steps.get(sessionId)
    return input === undefined ? '' : tutorContext(input)
  }

  /**
   * 실습 대화의 지금 걸음을 남기거나 거둔다. 다음 모델 요청부터 바뀐 지침이 실린다.
   * @param request - 대화, 걸음 id, 실습 파일.
   * @returns 지침이 붙어 있으면 true, 거뒀거나 모르는 걸음이면 false.
   */
  @Remote
  setStep(request: TutorialStepRequest): Promise<boolean> {
    return Promise.resolve(this.keep(request))
  }

  private keep(request: TutorialStepRequest): boolean {
    const sessionId = typeof request.sessionId === 'string' ? request.sessionId : ''
    if (sessionId === '' || sessionId.length > SESSION_ID_LIMIT) return false
    const input = request.step === null ? null : readTutorInput(request.step, request.appPath)
    if (input === null) {
      this.steps.delete(sessionId)
      return false
    }
    // 다시 넣어 가장 최근 것으로 둔다.
    this.steps.delete(sessionId)
    this.steps.set(sessionId, input)
    for (const oldest of this.steps.keys()) {
      if (this.steps.size <= SESSION_LIMIT) break
      this.steps.delete(oldest)
    }
    return true
  }
}
