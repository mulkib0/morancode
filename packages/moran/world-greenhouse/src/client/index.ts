/**
 * 식물 온실. 이 플러그인이 올라와 있는 동안만 마을 광장 오른쪽 잔디밭에 온실 건물이 서고, 새 대화 줄 오른쪽에
 * ‘광합성 활동지 예시’ 칩이 붙는다. 켜고 끄는 일은 플러그인 화면이 이 묶음(`dsh.bundle`)을 프로필에 더하고 빼는 것으로 한다.
 * 온실에 들어가면 모모가 실험 활동지를 권하고, [요청 쓰기]는 입력창에 요청 초안을 넣는다(보내기는 사용자가 한다).
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls the SlotRegistry service merge (ctx.slots) and the `conversation.hero.options` SlotMap entry.
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
// Type-only: pulls the village service merge (ctx.world).
import type {} from '@morancode/world/client'
import greenhouseUrl from './assets/greenhouse.webp'
import interiorUrl from './assets/room-conservatory.webp'
import { ExampleChip, type ExampleChipInjected } from './ExampleChip.tsx'
import { de, en, es, fr, ja, ko, NS, pt, ru, zh, type GreenhouseKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** 식물 온실 문구. */
    'moran-world-greenhouse': GreenhouseKey
  }
}

/** Required services: the dictionaries, the slot registry, and the village. */
export const inject = ['locale', 'slots', 'world']

/**
 * 온실 건물과 예시 칩을 붙인다. 플러그인이 내려가면 둘 다 함께 내려간다.
 * @param ctx - Client plugin context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ko, ja, es, fr, de, ru, pt }), 'moran-world-greenhouse: dictionaries')
  const t = ctx.locale.bind(NS)
  const writeRequest = (): void => { ctx.world.writeRequest(t('draft')) }
  ctx.effect(() => ctx.world.registerBuilding({
    id: 'greenhouse',
    label: () => t('building'),
    description: () => t('place'),
    image: greenhouseUrl,
    lot: 'east-lawn',
    icon: 'leaf',
    quest: 'greenhouse',
    enter: () => { ctx.world.speak('cat', t('say.enter'), t('cta.write'), writeRequest, interiorUrl) },
  }), 'moran-world-greenhouse: the greenhouse building')
  const chip: ExampleChipInjected = { writeRequest }
  ctx.slots.inject('conversation.hero.options', () => ctx.slots.register({
    name: 'conversation.hero.options', id: 'moran-world-greenhouse-example', locale: NS, inject: () => chip,
  }, ExampleChip))
}
