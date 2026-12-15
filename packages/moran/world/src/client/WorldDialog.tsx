/**
 * 마을 대화상자(프리뷰 `#popup`): 장소 이동, 대화 서재, 전시관, 이용 안내. 앱의 `Modal`(포커스 가두기, Esc, 바깥 클릭 닫기,
 * 닫으면 포커스 복귀)에 싣고 생김새만 프리뷰에 맞춘다. 열려 있는 동안 초점이 대화상자 안에 있으므로 광장 키는 먹지 않는다.
 */
import type { ReactNode } from 'react'
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import easelUrl from './assets/easel.webp'
import galleryUrl from './assets/room-gallery.webp'
import libraryUrl from './assets/room-library.webp'
import workbenchUrl from './assets/room-workbench.webp'
import seedlingUrl from './assets/seedling.webp'
import type { LibraryRow, WorldDialogKind, WorldDialogProps } from './contract.ts'
import { BUILDINGS, type BuildingId } from './engine/map.ts'
import { LineIcon, PixelIcon, type PixelIconName } from './icons.tsx'
import { QUEST_IDS, type ExhibitInput, type QuestId, type WorldExhibit } from './state.ts'
import { placeList, type PlaceEntry } from './town.ts'
import css from './WorldDialog.module.css'

type Translate = PropsLocale<'moran-world'>['t']

const QUEST_ICONS: Readonly<Record<QuestId, PixelIconName>> = {
  hello: 'cat', studio: 'folder', greenhouse: 'leaf', exhibit: 'scroll',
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

/** 처음부터 있는 건물의 아이콘. */
function buildingIcon(id: BuildingId): PixelIconName {
  return BUILDINGS.find(building => building.id === id)?.icon ?? 'book'
}

function placeRow(entry: PlaceEntry, t: Translate, goTo: (id: string) => void): ReactNode {
  if (entry.kind === 'building') {
    return (
      <Action key={entry.id} icon={buildingIcon(entry.id)} name={t(`place.${entry.id}`)} detail={t(`places.${entry.id}`)}
        onClick={() => { goTo(entry.id) }} />
    )
  }
  if (entry.kind === 'shop') {
    return <Action key={entry.id} icon="folder" name={entry.label} detail={t('places.shop')} onClick={() => { goTo(entry.id) }} />
  }
  return (
    <Action key={entry.id} icon={entry.building.icon} name={entry.building.label()} detail={entry.building.description?.()}
      onClick={() => { goTo(entry.id) }} />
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
  // 걸 수 있는 작품은 아직 걸지 않은 것만 보인다.
  const fresh = hangable.filter(work => !exhibits.some(item => item.workspaceId === work.workspaceId && item.path === work.path))
  return (
    <>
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
                    <button type="button" className={css.solid} onClick={() => { openExhibit(exhibit.id) }}>{t('gallery.open')}</button>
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

const INTERIORS = { library: libraryUrl, exhibit: galleryUrl, help: workbenchUrl }

const TITLES: Readonly<Record<WorldDialogKind, 'dialog.places' | 'dialog.library' | 'dialog.exhibit' | 'dialog.help'>> = {
  places: 'dialog.places', library: 'dialog.library', exhibit: 'dialog.exhibit', help: 'dialog.help',
}

/**
 * 마을 대화상자 하나. 닫혀 있으면 아무것도 그리지 않는다.
 * @param props - 열린 종류, 마을 상태, 목록과 동작.
 * @returns 대화상자.
 */
export function WorldDialog(props: WorldDialogProps): ReactNode {
  const {
    t, useDialog, useWorld, useBuildings, useTown, useLibrary, useHangable,
    close, goTo, openSession, newSession, openQuest, startWorksheet, openExhibit, takeDown, hang, formatTime, folderName,
  } = props
  const kind = useDialog(open => open)
  const exhibits = useWorld(state => state.exhibits)
  const buildings = useBuildings(list => list)
  const town = useTown(value => value)
  const rows = useLibrary(list => list)
  const hangable = useHangable(list => list)
  if (kind === null) return null
  const title = t(TITLES[kind])
  let body: ReactNode
  if (kind === 'places') {
    body = placeList(town, buildings).map(entry => placeRow(entry, t, goTo))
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
          <Action key={id} icon={QUEST_ICONS[id]} name={t(`quest.${id}`)} detail={t(`help.${id}`)} onClick={() => { openQuest(id) }} />
        ))}
        <p className={css.note}>{t('help.controls')}</p>
      </>
    )
  }
  // 종류가 바뀌면(장소 이동 → 전시관 등) 새 대화상자로 다시 붙여, 초점 가두기와 첫 줄 초점이 다시 걸리게 한다.
  // 같은 Modal을 그대로 쓰면 앞 대화상자의 줄이 사라지며 초점이 대화상자 밖으로 빠져 Esc가 먹지 않았다.
  return (
    <Modal key={kind} open headless onClose={close} title={title} className={css.popup ?? ''}>
      <h2 className={css.heading} data-world-dialog={kind}>{title}</h2>
      {kind !== 'places' && <img className={css.room} src={INTERIORS[kind]} alt="" draggable={false} />}
      <div className={css.middle}>{body}</div>
      {/* 닫기는 오른쪽 위에 보이지만 순서는 맨 뒤라, 열면 첫 줄에 초점이 간다(프리뷰 `show()`). */}
      <button type="button" className={css.close} aria-label={t('dialog.close')} title={t('dialog.close')} onClick={close}>
        <LineIcon name="cross" size={19} />
      </button>
    </Modal>
  )
}
