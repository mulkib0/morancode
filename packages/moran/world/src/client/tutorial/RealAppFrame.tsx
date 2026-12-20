/**
 * 실제 작업 폴더의 `school-bio-atlas/index.html`(패킹된 HTML Blob) 또는 배포된 Vercel URL을
 * 안전한 샌드박스 iframe 안에서 띄우고, 단계별 자동 점검 항목과 상호작용 기록을 보여 준다.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { TutorialAppCheck } from '../../types.ts'
import { LineIcon } from '../icons.tsx'
import type { TutorialKey } from './locales/index.ts'
import type { QuestTranslate } from './quest.ts'
import type { PreviewTelemetryEvent } from './talk.ts'
import css from './Atlas.module.css'

const CHECK_DETAIL_KEYS = {
  photo: 'tutorial.live.check.photo',
  name: 'tutorial.live.check.name',
  'interactive-switch': 'tutorial.live.check.interactiveSwitch',
  'photo-and-name': 'tutorial.live.check.photoAndName',
  'place-selector': 'tutorial.live.check.placeSelector',
  'place-kept': 'tutorial.live.check.placeKept',
  'card-list': 'tutorial.live.check.cardList',
  'category-filter': 'tutorial.live.check.categoryFilter',
  'category-controls': 'tutorial.live.check.categoryControls',
  'filter-logic': 'tutorial.live.check.filterLogic',
  'category-kept': 'tutorial.live.check.categoryKept',
  'observation-memo': 'tutorial.live.check.observationMemo',
  'supabase-client': 'tutorial.live.check.supabaseClient',
  'auth-and-review': 'tutorial.live.check.authAndReview',
  'no-secrets': 'tutorial.live.check.noSecrets',
  'memo-kept': 'tutorial.live.check.memoKept',
  'campus-places': 'tutorial.live.check.campusPlaces',
  'season-filter': 'tutorial.live.check.seasonFilter',
  'inquiry-question': 'tutorial.live.check.inquiryQuestion',
  'memo-guidance-visible-above-input': 'tutorial.live.check.memoGuidanceVisible',
  'prd-leaked-into-app': 'tutorial.live.check.prdIsolated',
  'distinct-counts-and-caution': 'tutorial.live.check.distinctCounts',
  'html-present': 'tutorial.live.check.htmlPresent',
  'missing-index-html': 'tutorial.live.check.missingIndexHtml',
} as const satisfies Record<string, TutorialKey>

function readStringField(obj: object, key: string): string {
  if (!(key in obj)) return ''
  const val: unknown = Reflect.get(obj, key)
  return typeof val === 'string' ? val : ''
}

/** RealAppFrame의 입력 속성. */
export interface RealAppFrameProps {
  readonly t: QuestTranslate
  readonly packedHtml: string | null
  readonly previewVersion: number | null
  readonly externalUrl?: string | null
  readonly appPath: string | null
  readonly checks: readonly TutorialAppCheck[]
  readonly missingReasons: readonly string[]
  readonly secretIssues: readonly string[]
  readonly events: readonly PreviewTelemetryEvent[]
  readonly interactive: boolean
  readonly onRefresh: () => void
  readonly onOpenFile: () => void
  readonly onOpenBrowser: () => void
  readonly onPreviewEvent: (event: PreviewTelemetryEvent) => void
}

/**
 * 실제 HTML 파일 또는 배포된 URL을 미리보기 iframe으로 렌더링한다.
 * @param props - 패킹 HTML, 점검 목록, 동작 콜백.
 * @returns 미리보기 패널.
 */
export function RealAppFrame(props: RealAppFrameProps): ReactNode {
  const {
    t, packedHtml, previewVersion, externalUrl, appPath, checks, missingReasons, secretIssues,
    events, interactive, onRefresh, onOpenFile, onOpenBrowser, onPreviewEvent,
  } = props
  const [blobUrl, setBlobUrl] = useState<string | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)

  useEffect(() => {
    if (packedHtml === null) {
      setBlobUrl(null)
      return
    }
    const url = URL.createObjectURL(new Blob([packedHtml], { type: 'text/html' }))
    setBlobUrl(url)
    return () => { URL.revokeObjectURL(url) }
  }, [packedHtml, previewVersion, reloadNonce])

  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      if (iframeRef.current === null || event.source !== iframeRef.current.contentWindow) return
      const data: unknown = event.data
      if (data === null || typeof data !== 'object') return
      if (Reflect.get(data, 'source') !== 'moran-atlas-preview') return
      onPreviewEvent({
        at: Date.now(),
        event: readStringField(data, 'event') || 'click',
        tag: readStringField(data, 'tag'),
        text: readStringField(data, 'text'),
        value: readStringField(data, 'value'),
      })
    }
    window.addEventListener('message', onMessage)
    return () => { window.removeEventListener('message', onMessage) }
  }, [onPreviewEvent])

  const useExternal = typeof externalUrl === 'string' && externalUrl !== ''
  const fileName = appPath?.split(/[\\/]/).pop() ?? t('tutorial.live.indexFile')
  const formatDetail = (detail: string): string => {
    const match = Object.entries(CHECK_DETAIL_KEYS).find(([k]) => k === detail)
    return match !== undefined ? t(match[1]) : detail
  }

  return (
    <div className={css.realFrameBox} data-real-preview="">
      <div className={css.realFrameBar}>
        <span className={css.realBadge}>
          <LineIcon name={useExternal ? 'external' : 'eye'} size={14} />
          {useExternal ? externalUrl : fileName}
        </span>
        <div className={css.line}>
          <button type="button" className={css.txt} onClick={() => { setReloadNonce(n => n + 1); onRefresh() }}>
            <LineIcon name="reset" size={14} />{t('tutorial.live.refresh')}
          </button>
          {appPath !== null && (
            <button type="button" className={css.txt} onClick={onOpenFile}>
              <LineIcon name="external" size={14} />{t('tutorial.atlas.file')}
            </button>
          )}
          {!interactive && appPath !== null && (
            <button type="button" className={css.txt} onClick={onOpenBrowser}>
              {t('tutorial.open.browser')}
            </button>
          )}
        </div>
      </div>

      {secretIssues.length > 0 && (
        <div className={css.alertBox} role="alert">
          <strong>{t('tutorial.trouble.secret.title')}</strong>
          <p>{secretIssues.join(' · ')}</p>
        </div>
      )}

      {!useExternal && blobUrl === null && (
        <p className={css.empty}>{t('tutorial.open.missing')}</p>
      )}

      {(useExternal || blobUrl !== null) && (
        <iframe
          ref={iframeRef}
          key={`${useExternal ? externalUrl : blobUrl ?? ''}:${String(reloadNonce)}`}
          className={css.realIframe}
          src={useExternal ? externalUrl : (blobUrl ?? undefined)}
          sandbox={useExternal ? 'allow-scripts allow-forms allow-same-origin allow-popups' : 'allow-scripts allow-forms'}
          title={t('tutorial.live.frameTitle')}
          data-real-iframe=""
        />
      )}

      {checks.length > 0 && (
        <div className={css.checkChips} aria-label={t('tutorial.live.checksLabel')}>
          {checks.map(item => (
            <span key={item.id} className={item.ok ? css.checkOk : css.checkMiss}>
              <LineIcon name={item.ok ? 'check' : 'cross'} size={13} />
              {formatDetail(item.detail)}
            </span>
          ))}
        </div>
      )}

      {missingReasons.length > 0 && (
        <p className={css.task} role="status">
          <LineIcon name="locate" size={16} />
          <span>{t('tutorial.live.missingFeatures', { items: missingReasons.map(formatDetail).join(', ') })}</span>
        </p>
      )}

      {events.length > 0 && (
        <div className={css.tiny}>
          {t('tutorial.live.lastInteraction', {
            action: events[0]?.text || events[0]?.value || events[0]?.tag || '-',
          })}
        </div>
      )}
    </div>
  )
}
