/**
 * 광장 엔진과 바깥 동작을 잇는 고리. 엔진은 광장이 떠 있는 동안만 있으므로, 함께 보기로 바꾸자마자 부른 일(반짝임,
 * 초점 주기)은 엔진이 붙을 때까지 잠깐 기다렸다가 한다. 오래 붙지 않으면 버린다.
 */
import type { PlazaEngine } from './engine/engine.ts'

/** 기다린 일을 버리는 시간(ms). */
const PENDING_LIFETIME = 2000

/** 엔진 고리. */
export interface PlazaLink {
  /** 지금 붙어 있는 엔진. 광장이 안 보이면 null. */
  readonly engine: PlazaEngine | null
  /**
   * 엔진이 있으면 곧바로, 없으면 붙는 대로 한다.
   * @param run - 할 일.
   * @param lifetime - 붙기를 기다리는 시간(ms). 넘으면 버린다. 기본 2초.
   */
  whenReady(run: (engine: PlazaEngine) => void, lifetime?: number): void
  /**
   * 엔진을 붙인다(광장 컴포넌트가 부른다).
   * @param engine - 새 엔진.
   * @returns 떼는 함수.
   */
  attach(engine: PlazaEngine): () => void
}

/**
 * 빈 고리를 만든다.
 * @returns 고리.
 */
export function createPlazaLink(): PlazaLink {
  let current: PlazaEngine | null = null
  let pending: { readonly until: number; readonly run: (engine: PlazaEngine) => void }[] = []
  return {
    get engine() { return current },
    whenReady(run, lifetime = PENDING_LIFETIME) {
      if (current !== null) { run(current); return }
      pending.push({ until: Date.now() + lifetime, run })
    },
    attach(engine) {
      current = engine
      const now = Date.now()
      const due = pending.filter(item => now < item.until)
      pending = []
      for (const item of due) item.run(engine)
      return () => { if (current === engine) current = null }
    },
  }
}
