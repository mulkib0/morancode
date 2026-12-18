/**
 * 사이드바 `sidebar.extra` 섹션: 다섯 구역(분수 광장·노을 들판·등대 포구·별빛 숲·벚꽃 온천섬) 탐험 현황과 이동 단추.
 * 현재 서 있는 구역을 표시하고 방문한 구역 수를 세며, 머리말을 누르면 전체 마을 지도를 연다.
 */
import type { ReactNode } from 'react'
import type { ExploreGuideProps } from './contract.ts'
import { AREA_ORDER, AREAS, type AreaId } from './engine/map.ts'
import { LineIcon, PixelIcon } from './icons.tsx'
import type { WorldKey } from './locales.ts'
import css from './ExploreGuide.module.css'

const AREA_NAME_KEY: Readonly<Record<AreaId, WorldKey>> = {
  center: 'area.center.name',
  west: 'area.west.name',
  east: 'area.east.name',
  north: 'area.north.name',
  island: 'area.island.name',
}

/**
 * 사이드바 ‘마을 탐험’ 섹션.
 * @param props - 마을 상태, 구역 이동·지도 열기 동작, 다국어 사전.
 * @returns 구역 목록 섹션.
 */
export function ExploreGuide({ t, useWorld, goToArea, openMap }: ExploreGuideProps): ReactNode {
  const area = useWorld(state => state.hero.area)
  const visited = useWorld(state => state.visited)
  return (
    <section className={css.explore} aria-label={t('explore.heading')} data-world-explore="">
      <button type="button" className={css.header} onClick={openMap} aria-label={t('map.openLabel')}>
        <span className={css.heading}>{t('explore.heading')}</span>
        <span className={css.counter}>
          <span>{t('explore.tally', { count: visited.length, total: AREA_ORDER.length })}</span>
          <LineIcon name="right" size={13} />
        </span>
      </button>
      <ul className={css.list}>
        {AREA_ORDER.map((id) => {
          const here = area === id
          const seen = visited.includes(id)
          return (
            <li key={id}>
              <button
                type="button"
                className={css.area}
                data-area={id}
                data-here={here || undefined}
                data-visited={seen || undefined}
                aria-current={here ? 'location' : undefined}
                onClick={() => { goToArea(id) }}
              >
                <PixelIcon name={AREAS[id].icon} size={18} />
                <span className={css.name}>{t(AREA_NAME_KEY[id])}</span>
                <span className={css.trail}>
                  {here
                    ? <span className={css.here}>{t('explore.here')}</span>
                    : seen
                      ? <LineIcon name="check" size={15} />
                      : <LineIcon name="right" size={13} />}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
