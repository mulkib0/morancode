/**
 * 마을 밖 앱 화면에 붙는 조각: 플러그인 화면 ‘마을 플러그인’ 묶음의 ‘식물 온실’·‘모란 마을’ 줄(`plugins.item`)과, AI가 파일을
 * 만든 대화 답 아래의 ‘내 전시관에 걸기’(`conversation.chat.turnTail`). 앱 화면 안이라 생김새는 앱 단추·파일 아이콘을 그대로 쓴다.
 * 두 줄은 카드 그림 칸(`view: 'icon'`)도 직접 그린다.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { Button, FileTypeIcon } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ExhibitTailProps, GreenhouseItemProps, TownItemProps } from './contract.ts'
import css from './Exhibit.module.css'
import { PixelIcon } from './icons.tsx'
import { workTitle } from './results.ts'

/**
 * 플러그인 화면의 ‘식물 온실’ 줄. 카드 한 줄(`summary`)은 설명, 카드 끝(`value`)과 연 쪽(`page`)은 [온실로 이동]·[켜기]/[끄기].
 * 켜짐은 온실 건물이 광장에 실제로 서 있는지로 읽는다. 바꾸는 중에는 단추를 잠근다.
 * @param props - 슬롯 속성.
 * @returns 보기에 맞는 조각.
 */
export function GreenhouseItem(props: GreenhouseItemProps): ReactNode {
  const { view, t, useOn, useBusy, useVillage, setOn, goToGreenhouse, image } = props
  const on = useOn(value => value)
  const busy = useBusy(value => value)
  const village = useVillage(value => value)
  if (view === 'icon') return <img className={css.icon} src={image} alt="" draggable={false} data-world-item-icon="" />
  const summary = t(village ? 'greenhouse.summary' : 'greenhouse.summaryNoVillage')
  if (view === 'summary') return summary
  const controls = (
    <span className={css.controls} data-world-greenhouse-controls="">
      {on && village && (
        <Button size="sm" variant="outline" disabled={busy} onClick={goToGreenhouse}>{t('greenhouse.goTo')}</Button>
      )}
      <Button size="sm" variant={on ? 'outline' : 'primary'} disabled={busy} aria-busy={busy}
        aria-label={t(on ? 'greenhouse.offLabel' : 'greenhouse.onLabel')}
        onClick={() => { setOn(!on) }}>
        {t(on ? 'greenhouse.off' : 'greenhouse.on')}
      </Button>
    </span>
  )
  if (view === 'value') return controls
  return (
    <div className={css.page}>
      <img className={css.picture} src={image} alt="" draggable={false} />
      <p className={css.pageText}>{summary}</p>
      {controls}
    </div>
  )
}

/**
 * 플러그인 화면의 ‘모란 마을’ 줄. 켜져 있으면 [마을 보기]·[끄기], 꺼져 있으면 [켜기]만. 꺼도 이 줄은 남아 다시 켤 수 있다.
 * @param props - 슬롯 속성.
 * @returns 보기에 맞는 조각.
 */
export function TownItem(props: TownItemProps): ReactNode {
  const { view, t, useOn, setOn, openVillage } = props
  const on = useOn(value => value)
  if (view === 'icon') return <span className={css.icon} data-world-item-icon=""><PixelIcon name="gem" size={29} /></span>
  if (view === 'summary') return t('town.summary')
  const controls = (
    <span className={css.controls} data-world-town-controls="">
      {on && <Button size="sm" variant="outline" onClick={openVillage}>{t('town.view')}</Button>}
      <Button size="sm" variant={on ? 'outline' : 'primary'} aria-label={t(on ? 'town.offLabel' : 'town.onLabel')}
        onClick={() => { setOn(!on) }}>
        {t(on ? 'town.off' : 'town.on')}
      </Button>
    </span>
  )
  if (view === 'value') return controls
  return (
    <div className={css.page}>
      <span className={css.picture}><PixelIcon name="gem" size={48} /></span>
      <p className={css.pageText}>{t('town.summary')}</p>
      {controls}
    </div>
  )
}

/**
 * AI가 이 턴에 만들거나 고친 파일 가운데 디스크에 있는 것을 답 아래에 늘어놓고, 파일마다 [내 전시관에 걸기]를 단다.
 * 이미 건 파일은 [전시관 보기]가 된다. 대화가 아직 일하는 중이거나 남은 파일이 없으면 아무것도 그리지 않는다.
 * @param props - 슬롯 속성(턴, 대화, 마을 상태와 동작).
 * @returns 파일 줄들.
 */
export function ExhibitTail(props: ExhibitTailProps): ReactNode {
  const { turn, openFile, sessionId, useSessions, useWorld, turnFiles, workspaceOf, hang, openGallery, t } = props
  const running = useSessions(state => state.byId[sessionId]?.running === true)
  const cwd = useSessions(state => state.byId[sessionId]?.cwd)
  const number = turn.turn
  const ended = turn.end !== undefined
  const [files, setFiles] = useState<readonly string[]>([])
  useEffect(() => {
    if (running || !ended) { setFiles([]); return }
    let live = true
    turnFiles(sessionId, number).then(
      (found) => { if (live) setFiles(found) },
      (error: unknown) => { console.error('moran-world: checking the produced files failed', error) },
    )
    return () => { live = false }
  }, [running, ended, number, sessionId, turnFiles])
  const exhibits = useWorld(state => state.exhibits)
  if (files.length === 0) return null
  const workspaceId = workspaceOf(sessionId) ?? cwd ?? ''
  return (
    <div className={css.tail} data-world-exhibit-tail="">
      {files.map((path) => {
        const title = workTitle(path)
        const hung = exhibits.some(item => item.workspaceId === workspaceId && item.path === path)
        return (
          <div key={path} className={css.row}>
            <Button size="sm" variant="outline" className={css.file} title={path}
              icon={<FileTypeIcon path={path} size={16} />} onClick={() => { openFile(path) }}>
              <span className={css.fileName}>{title}</span>
            </Button>
            {hung
              ? <Button size="sm" variant="outline" onClick={openGallery}>{t('tail.view')}</Button>
              : (
                <Button size="sm" variant="primary" data-world-hang="" aria-label={t('tail.hangLabel', { title })}
                  onClick={() => { hang({ title, workspaceId, sessionId, path }) }}>
                  {t('tail.hang')}
                </Button>
              )}
          </div>
        )
      })}
    </div>
  )
}
