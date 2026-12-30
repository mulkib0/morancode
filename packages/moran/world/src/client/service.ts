/**
 * `ctx.world`: 다른 플러그인이 광장에 건물을 세우고, 주민의 말풍선과 광장 위 알림을 띄우는 길. 등록하면 광장이 그 건물을
 * 그리고, 해제 함수를 부르면 내린다. 건물은 정해진 빈터({@link LotId})에만 선다. 빈터 하나에는 먼저 등록한 건물 하나만 선다.
 */
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { BadgeIcon, LotId, ResidentId } from './engine/map.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** 모란 마을: 광장에 건물을 세우고 주민이 말하게 한다. */
    world: WorldService
  }
}

/** 광장에 세울 건물. */
export interface WorldBuilding {
  /** 건물 id. 처음부터 있는 건물·주민 id(`school`, `cat` 등)와 `shop:`으로 시작하는 공방 id와 겹치지 않게 짓는다. */
  readonly id: string
  /** 간판 문구. 언어를 바꾸면 다시 부른다. */
  readonly label: () => string
  /** ‘장소 이동’ 목록에서 이름 아래 붙는 한 줄. 없으면 이름만 보인다. */
  readonly description?: () => string
  /** 건물 그림 URL(아래 가운데가 빈터의 바닥에 닿는다). */
  readonly image: string
  /** 설 빈터. */
  readonly lot: LotId
  /** 간판 아이콘. */
  readonly icon: BadgeIcon
  /**
   * 이 건물이 서면 끝나는 첫걸음 단계. 식물 온실은 `greenhouse`: 서는 순간 3단계를 끝낸 것으로 남기고,
   * 모모는 다음 안내로 넘어간다. 건물이 내려가도 완료 이력은 남는다.
   */
  readonly quest?: 'greenhouse'
  /** 가까이서 Space를 누르거나 간판·출입문을 눌러 닿았을 때, 또는 ‘장소 이동’에서 골랐을 때. */
  readonly enter: () => void
}

/** 말풍선 단추. */
export interface WorldSpeechAction {
  readonly label: string
  readonly run: () => void
}

/** 광장 아래쪽 가운데 말풍선 하나. */
export interface WorldSpeech {
  /** 말하는 주민(얼굴 그림과 이름). 명소 이야기일 때는 생략한다. */
  readonly speaker?: ResidentId
  /** 명소·지물 이야기 제목(주민 대사가 아닐 때). */
  readonly title?: string
  /** 명소 구역 이름 등 보조 제목. */
  readonly subtitle?: string
  readonly text: string
  /** 입장 안내에서 주민 뒤에 보이는 실내 그림. */
  readonly scene?: string
  /** 다음 행동을 안내하는 단추. 없으면 닫기만 있다. */
  readonly action?: WorldSpeechAction
  /** 띄운 차례. 같은 말을 다시 띄워도 새 말풍선으로 본다. */
  readonly seq: number
}

/** 광장 위쪽 가운데 알림 한 줄. */
export interface WorldNotice {
  readonly text: string
  readonly seq: number
}

/** 다른 플러그인이 쓰는 마을 서비스. */
export interface WorldService {
  /**
   * 건물을 세운다.
   * @param building - 세울 건물.
   * @returns 건물을 내리는 함수.
   */
  registerBuilding(building: WorldBuilding): () => void
  /**
   * 주민이 말풍선으로 말한다. 광장이 안 보이면 함께 보기로 바꿔 보인다. 걷기 시작하거나 닫기·Esc를 누르면 닫힌다.
   * @param speaker - 말하는 주민.
   * @param text - 대사.
   * @param label - 말풍선의 행동 단추 문구. 없으면 단추가 없다.
   * @param run - 단추를 눌렀을 때(Space·Enter로도 누른다). 누르면 말풍선이 먼저 닫힌다.
   * @param scene - 주민 뒤에 보일 실내 그림 URL.
   */
  speak(speaker: ResidentId, text: string, label?: string, run?: () => void, scene?: string): void
  /**
   * 광장 위쪽 가운데에 알림을 3.2초 띄운다. 광장이 안 보이면 띄우지 않는다.
   * @param text - 알림 문구.
   */
  say(text: string): void
  /**
   * 요청 초안을 지금 열린 대화의 입력창에 넣고 초점을 준다. 함께 보기로 바꾸고 ‘아래 입력창에서 요청을 보내 보세요.’를 띄운다.
   * 입력창에 쓰던 글이 있으면 지우지 않고, 모모가 덧붙일지 묻는다. **보내지는 않는다.** 보내기는 사용자가 한다.
   * @param text - 넣을 요청 글.
   */
  writeRequest(text: string): void
}

/** 서비스와, 광장이 읽는 등록 목록. */
export interface WorldRegistry {
  readonly service: WorldService
  /** 등록 순서대로의 건물. */
  readonly buildings: ObservableSnapshot<readonly WorldBuilding[]>
}

/**
 * 건물 등록부를 만든다.
 * @param voice - 말풍선·알림·요청 초안을 실제로 띄우는 쪽.
 * @returns 서비스와 등록 목록.
 */
export function createWorldRegistry(voice: Pick<WorldService, 'speak' | 'say' | 'writeRequest'>): WorldRegistry {
  const buildings = createSnapshotStore<readonly WorldBuilding[]>([])
  const service: WorldService = {
    registerBuilding(building) {
      buildings.set([...buildings.getSnapshot().filter(item => item.id !== building.id), building])
      let done = false
      return () => {
        if (done) return
        done = true
        buildings.set(buildings.getSnapshot().filter(item => item !== building))
      }
    },
    speak: (...args) => { voice.speak(...args) },
    say: (text) => { voice.say(text) },
    writeRequest: (text) => { voice.writeRequest(text) },
  }
  return { service, buildings }
}

/**
 * 빈터마다 먼저 등록한 건물 하나만 고른다.
 * @param buildings - 등록 순서대로의 건물.
 * @returns 실제로 서는 건물.
 */
export function standingBuildings(buildings: readonly WorldBuilding[]): readonly WorldBuilding[] {
  const taken = new Set<LotId>()
  return buildings.filter((building) => {
    if (taken.has(building.lot)) return false
    taken.add(building.lot)
    return true
  })
}
