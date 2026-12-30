/**
 * 모란 마을(MoRanCode World) 클라이언트 플러그인. 가운데 열 위에 전환 줄과 분수 광장을, 사이드바 작업 폴더 아래에
 * 첫걸음 섹션을, 레일에 마을 칸을 붙이고, 다른 플러그인이 건물을 세우는 `ctx.world`를 내놓는다. 붙이는 일은 `mount.ts`.
 * 생성된 Remote 정의(튜토리얼의 걸음을 Host에 알리는 `worldTutorial`)를 넘겨 `mount.ts`가 올린다.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import remote from '@morancode/world/remote'
import { mountWorld } from './mount.ts'

export type { WorldBuilding, WorldService, WorldSpeech, WorldSpeechAction, WorldNotice } from './service.ts'
export type { LotId, BadgeIcon, ResidentId } from './engine/map.ts'
export type { ExhibitInput, WorldExhibit } from './state.ts'

/** Required services. */
export const inject = ['slots', 'layout', 'locale', 'workspaces', 'sessions', 'uiWorkspace']

/**
 * 마을을 붙인다.
 * @param ctx - Client root context.
 */
export async function apply(ctx: ClientContext): Promise<void> {
  await mountWorld(ctx, remote)
}
