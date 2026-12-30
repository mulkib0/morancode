/**
 * 마을 대화상자(프리뷰 `#popup`): 마을 지도(5구역 나침반 배치 + 명소 목록), 선착장 배 타기(서·중·동 선택),
 * 대화 서재, 전시관, 이용 안내. 앱의 `Modal`(포커스 가두기, Esc, 바깥 클릭 닫기, 닫으면 포커스 복귀)에 싣는다.
 */
import { useState, type ReactNode } from 'react'
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import easelUrl from './assets/easel.webp'
import galleryUrl from './assets/room-gallery.webp'
import libraryUrl from './assets/room-library.webp'
import workbenchUrl from './assets/room-workbench.webp'
import seedlingUrl from './assets/seedling.webp'
import type { LibraryRow, WorldDialogKind, WorldDialogProps } from './contract.ts'
import { AREA_ORDER, COAST_AREAS, EXPLORE_SITES, type AreaId, type PlaceId } from './engine/map.ts'
import { LineIcon, PixelIcon, type PixelIconName } from './icons.tsx'
import type { WorldKey } from './locales.ts'
import { AREA_SCENE_URLS } from './Plaza.tsx'
import { QUEST_IDS, type ExhibitInput, type QuestId, type WorldExhibit } from './state.ts'
import { placeList, type PlaceEntry } from './town.ts'
import { Book, observations, ReviewRow } from './tutorial/Book.tsx'
import atlasCss from './tutorial/Atlas.module.css'
import css from './WorldDialog.module.css'

type Translate = PropsLocale<'moran-world'>['t']

const QUEST_ICONS: Readonly<Record<QuestId, PixelIconName>> = {
  hello: 'cat', studio: 'folder', greenhouse: 'leaf', exhibit: 'scroll',
}

const AREA_NAME_KEY: Readonly<Record<AreaId, WorldKey>> = {
  center: 'area.center.name',
  west: 'area.west.name',
  east: 'area.east.name',
  north: 'area.north.name',
  island: 'area.island.name',
}

const AREA_SUB_KEY: Readonly<Record<AreaId, WorldKey>> = {
  center: 'area.center.sub',
  west: 'area.west.sub',
  east: 'area.east.sub',
  north: 'area.north.sub',
  island: 'area.island.sub',
}

const BUILDING_PLACE_KEY: Readonly<Record<string, WorldKey>> = {
  school: 'place.school',
  library: 'place.library',
  bench: 'place.bench',
  exhibit: 'place.exhibit',
  market: 'place.market',
}

const SITE_NAME_KEY: Readonly<Record<string, WorldKey>> = {
  fountain: 'site.fountain.name',
  mill: 'site.mill.name',
  bakery: 'site.bakery.name',
  barn: 'site.barn.name',
  well: 'site.well.name',
  inn: 'site.inn.name',
  boatshop: 'site.boatshop.name',
  beacon: 'site.beacon.name',
  tree: 'site.tree.name',
  stars: 'site.stars.name',
  ruin: 'site.ruin.name',
  camp: 'site.camp.name',
  herbs: 'site.herbs.name',
  archive: 'site.archive.name',
  dew: 'site.dew.name',
  weave: 'site.weave.name',
  hall: 'site.hall.name',
  cart: 'site.cart.name',
  springbath: 'site.springbath.name',
  cherry: 'site.cherry.name',
  tea: 'site.tea.name',
  beach: 'site.beach.name',
  blue: 'site.blue.name',
  green: 'site.green.name',
}

const QUEST_NAME_KEY: Readonly<Record<QuestId, WorldKey>> = {
  hello: 'quest.hello',
  studio: 'quest.studio',
  greenhouse: 'quest.greenhouse',
  exhibit: 'quest.exhibit',
}

const HELP_DETAIL_KEY: Readonly<Record<QuestId, WorldKey>> = {
  hello: 'help.hello',
  studio: 'help.studio',
  greenhouse: 'help.greenhouse',
  exhibit: 'help.exhibit',
}

/** 대화상자 한 줄: 픽셀 아이콘, 굵은 이름, 작은 설명, 오른쪽 `>`. */
function Action({ icon, name, detail, onClick }: {
  icon: PixelIconName
  name: string
  detail?: string | undefined
  onClick: () => void
}): ReactNode {
  return (
    <button type="button" className={css.action} onClick={onClick}>
      {icon === 'leaf'
        ? <img src={seedlingUrl} className={css.seedling} alt="" draggable={false} />
        : <PixelIcon name={icon} size={24} />}
      <span className={css.actionText}>
        <strong>{name}</strong>
        {detail !== undefined && detail !== '' && <small>{detail}</small>}
      </span>
      <LineIcon name="right" size={16} />
    </button>
  )
}

function entryName(entry: PlaceEntry, t: Translate): string {
  if (entry.kind === 'building') return t(BUILDING_PLACE_KEY[entry.id] ?? 'place.school')
  if (entry.kind === 'shop') return entry.label
  return entry.building.label()
}

function VillageMap({ heroArea, visited, centerPlaces, t, onWalkArea, onWalkSite }: {
  readonly heroArea: AreaId
  readonly visited: readonly AreaId[]
  readonly centerPlaces: readonly PlaceEntry[]
  readonly t: Translate
  readonly onWalkArea: (area: AreaId) => void
  readonly onWalkSite: (id: PlaceId) => void
}): ReactNode {
  return (
    <>
      <div className={css.atlasLine}>
        <span>{t('map.lead')}</span>
        <b>{t('explore.visitedTally', { count: visited.length, total: AREA_ORDER.length })}</b>
      </div>
      <div className={css.atlasGrid}>
        <span className={css.compass}>{t('map.north')}</span>
        {AREA_ORDER.map((id) => {
          const here = heroArea === id
          const seen = visited.includes(id)
          return (
            <button
              key={id}
              type="button"
              className={`${css.region} ${css[id] ?? ''} ${here ? css.now : ''}`}
              data-area={id}
              aria-current={here ? 'location' : undefined}
              onClick={() => { onWalkArea(id) }}
            >
              <img src={AREA_SCENE_URLS[id]} alt="" draggable={false} />
              <strong>{t(AREA_NAME_KEY[id])}</strong>
              {here && <small>{t('explore.here')}</small>}
              {!here && seen && (
                <small aria-hidden="true"><LineIcon name="check" size={12} /></small>
              )}
            </button>
          )
        })}
      </div>
      <div className={css.pickSites}>
        {AREA_ORDER.map((areaId) => {
          const sites = EXPLORE_SITES.filter(
            site => site.area === areaId && site.portal === undefined && site.boat === undefined && site.id !== 'fountain',
          )
          return (
            <section key={areaId}>
              <b>{t(AREA_NAME_KEY[areaId])}</b>
              <div className={css.siteList}>
                {areaId === 'center' && (
                  <>
                    <button type="button" onClick={() => { onWalkSite('fountain') }}>
                      {t('site.fountain.short')}
                    </button>
                    {centerPlaces.map(entry => (
                      <button key={entry.id} type="button" onClick={() => { onWalkSite(entry.id) }}>
                        {entryName(entry, t)}
                      </button>
                    ))}
                  </>
                )}
                {sites.map(site => (
                  <button key={site.id} type="button" onClick={() => { onWalkSite(site.id) }}>
                    {t(SITE_NAME_KEY[site.id] ?? 'site.fountain.name')}
                  </button>
                ))}
              </div>
            </section>
          )
        })}
      </div>
    </>
  )
}

function BoatPicker({ t, onSail }: {
  readonly t: Translate
  readonly onSail: (area: AreaId) => void
}): ReactNode {
  return (
    <div className={css.boatOptions}>
      {COAST_AREAS.map(areaId => (
        <button key={areaId} type="button" className={css.boatOption} onClick={() => { onSail(areaId) }}>
          <img src={AREA_SCENE_URLS[areaId]} alt="" draggable={false} />
          <span className={css.boatText}>
            <strong>{t(AREA_NAME_KEY[areaId])}</strong>
            <small>{t(AREA_SUB_KEY[areaId])}</small>
          </span>
          <LineIcon name="right" size={16} />
        </button>
      ))}
    </div>
  )
}

function LibraryList({ rows, t, formatTime, openSession, newSession }: {
  rows: readonly LibraryRow[]
  t: Translate
  formatTime: (ms: number) => string
  openSession: (sessionId: string) => void
  newSession: () => void
}): ReactNode {
  return (
    <>
      {rows.length === 0
        ? <p className={css.text}>{t('library.empty')}</p>
        : (
          <div className={css.scroll} data-world-library="">
            {rows.map(row => (
              <Action key={row.sessionId} icon="scroll" name={row.title}
                detail={[row.folder, row.running ? t('library.running') : formatTime(row.updatedAt)].filter(Boolean).join(' · ')}
                onClick={() => { openSession(row.sessionId) }} />
            ))}
          </div>
        )}
      <Action icon="quill" name={t('library.new')} onClick={newSession} />
    </>
  )
}

function Gallery({ exhibits, hangable, t, formatTime, folderName, openExhibit, takeDown, hang, startWorksheet }: {
  exhibits: readonly WorldExhibit[]
  hangable: readonly ExhibitInput[]
  t: Translate
  formatTime: (ms: number) => string
  folderName: (workspaceId: string) => string
  openExhibit: (id: string) => void
  takeDown: (id: string) => void
  hang: (work: ExhibitInput) => void
  startWorksheet: () => void
}): ReactNode {
  const [selected, setSelected] = useState<WorldExhibit>()
  const fresh = hangable.filter(work => !exhibits.some(item => item.workspaceId === work.workspaceId && item.path === work.path))
  return (
    <>
      {selected?.atlas && <Modal open headless title={selected.title} onClose={() => { setSelected(undefined) }}
        className={`${atlasCss.surface} ${atlasCss.popup} ${atlasCss.demo}`}>
        <header className={atlasCss.dtop}><h2>{selected.title}</h2>
          <button type="button" aria-label={t('dialog.close')} onClick={() => { setSelected(undefined) }}><LineIcon name="cross" /></button>
        </header>
        <div className={atlasCss.dbody}>
          {selected.atlas.kind === 'book' ? <Book t={t} data={selected.atlas.data} full />
            : <ReviewRow model={observations(t, selected.atlas.data)} row={observations(t, selected.atlas.data).own} />}
          <div className={atlasCss.liveActions}>
            <button type="button" className={atlasCss.outline} onClick={() => { openExhibit(selected.id) }}>
              {t('tutorial.atlas.file')}
            </button>
            {selected.liveUrl && (
              <a className={atlasCss.extLink} href={selected.liveUrl} target="_blank" rel="noopener noreferrer">
                <LineIcon name="external" size={14} />{t('tutorial.live.openLiveUrl')}
              </a>
            )}
            {selected.repoUrl && (
              <a className={atlasCss.extLink} href={selected.repoUrl} target="_blank" rel="noopener noreferrer">
                <LineIcon name="external" size={14} />{t('tutorial.live.openRepoUrl')}
              </a>
            )}
          </div>
        </div>
      </Modal>}
      {exhibits.length === 0
        ? <p className={css.text}>{t('gallery.empty')}</p>
        : (
          <div className={css.scroll} data-world-gallery="">
            {exhibits.map((exhibit) => {
              const folder = folderName(exhibit.workspaceId)
              return (
                <div key={exhibit.id} className={css.frame} data-world-exhibit={exhibit.id}>
                  <img src={easelUrl} height={54} alt="" draggable={false} />
                  <strong>{exhibit.title}</strong>
                  <small>{[folder, formatTime(exhibit.createdAt)].filter(Boolean).join(' · ')}</small>
                  <span className={css.frameActions}>
                    <button type="button" className={css.solid} onClick={() => {
                      if (exhibit.atlas) setSelected(exhibit); else openExhibit(exhibit.id)
                    }}>{t('gallery.open')}</button>
                    {exhibit.liveUrl && (
                      <a className={css.outline} href={exhibit.liveUrl} target="_blank" rel="noopener noreferrer">
                        {t('tutorial.live.openLiveUrl')}
                      </a>
                    )}
                    <button type="button" className={css.outline} onClick={() => { takeDown(exhibit.id) }}>{t('gallery.takeDown')}</button>
                  </span>
                </div>
              )
            })}
          </div>
        )}
      {fresh.length > 0 && (
        <>
          <h3 className={css.subheading}>{t('gallery.hangable')}</h3>
          <div className={css.scroll} data-world-hangable="">
            {fresh.map(work => (
              <Action key={`${work.sessionId}:${work.path}`} icon="scroll" name={work.title} detail={t('gallery.hang')}
                onClick={() => { hang(work) }} />
            ))}
          </div>
        </>
      )}
      {exhibits.length === 0 && fresh.length === 0 && <Action icon="leaf" name={t('gallery.first')} onClick={startWorksheet} />}
    </>
  )
}

const INTERIORS: Partial<Record<WorldDialogKind, string>> = {
  library: libraryUrl,
  exhibit: galleryUrl,
  help: workbenchUrl,
}

const TITLES: Readonly<Record<WorldDialogKind, WorldKey>> = {
  places: 'map.title',
  pier: 'boat.title',
  library: 'dialog.library',
  exhibit: 'dialog.exhibit',
  help: 'dialog.help',
}

/**
 * 마을 대화상자 하나. 닫혀 있으면 아무것도 그리지 않는다.
 * @param props - 열린 종류, 마을 상태, 목록과 동작.
 * @returns 대화상자.
 */
export function WorldDialog(props: WorldDialogProps): ReactNode {
  const {
    t, useDialog, useWorld, useBuildings, useTown, useLibrary, useHangable,
    close, walkToArea, walkToSite, sailTo, openSession, newSession, openQuest, startWorksheet, openExhibit,
    takeDown, hang, formatTime, folderName,
  } = props
  const kind = useDialog(open => open)
  const exhibits = useWorld(state => state.exhibits)
  const heroArea = useWorld(state => state.hero.area)
  const visited = useWorld(state => state.visited)
  const buildings = useBuildings(list => list)
  const town = useTown(value => value)
  const rows = useLibrary(list => list)
  const hangable = useHangable(list => list)
  if (kind === null) return null

  const title = t(TITLES[kind])
  const interior = INTERIORS[kind]
  let body: ReactNode
  if (kind === 'places') {
    body = (
      <VillageMap
        heroArea={heroArea}
        visited={visited}
        centerPlaces={placeList(town, buildings)}
        t={t}
        onWalkArea={(area) => { close(); walkToArea(area) }}
        onWalkSite={(id) => { close(); walkToSite(id) }}
      />
    )
  } else if (kind === 'pier') {
    body = <BoatPicker t={t} onSail={(area) => { close(); sailTo(area) }} />
  } else if (kind === 'library') {
    body = <LibraryList rows={rows} t={t} formatTime={formatTime} openSession={openSession} newSession={newSession} />
  } else if (kind === 'exhibit') {
    body = (
      <Gallery exhibits={exhibits} hangable={hangable} t={t} formatTime={formatTime} folderName={folderName}
        openExhibit={openExhibit} takeDown={takeDown} hang={hang} startWorksheet={startWorksheet} />
    )
  } else {
    body = (
      <>
        {QUEST_IDS.map(id => (
          <Action key={id} icon={QUEST_ICONS[id]} name={t(QUEST_NAME_KEY[id])} detail={t(HELP_DETAIL_KEY[id])}
            onClick={() => { openQuest(id) }} />
        ))}
        <p className={css.note}>{t('help.controls')}</p>
      </>
    )
  }

  const extraClass = kind === 'places' ? ` ${css.atlas}` : kind === 'pier' ? ` ${css.pierModal}` : ''

  return (
    <Modal key={kind} open headless onClose={close} title={title} className={`${css.popup ?? ''}${extraClass}`}>
      <h2 className={css.heading} data-world-dialog={kind}>{title}</h2>
      {interior !== undefined && <img className={css.room} src={interior} alt="" draggable={false} />}
      <div className={css.middle}>{body}</div>
      <button type="button" className={css.close} aria-label={t('dialog.close')} title={t('dialog.close')} onClick={close}>
        <LineIcon name="cross" size={19} />
      </button>
    </Modal>
  )
}
