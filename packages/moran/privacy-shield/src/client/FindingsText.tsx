/** React-only text projection. Never place the original secret in a DOM attribute. */
import type { ReactNode } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { entityKey, mandatory, type projectReview } from './pending-review.ts'
import css from './ShieldStyles.module.css'

type Props = PropsLocale<'moranPrivacyShield'> & {
  draft: string
  projection: ReturnType<typeof projectReview>
}

/**
 * Render only validated draft ranges and the corresponding outgoing preview.
 * @param props - Original local draft, checked projection and translator.
 * @returns Localized comparison with folded mandatory values.
 */
export function FindingsText({ projection, t }: Props) {
  const source = projection.source
  const nodes: ReactNode[] = []
  let cursor = 0
  if (!projection.hasSpanMismatch) {
    for (const { finding, index } of projection.spans) {
      const { start, end, entity_type } = finding
      const folded = mandatory(finding)
      nodes.push(source.slice(cursor, start), (
        <mark className={folded ? css.folded : css.mark} key={index}>
          {folded ? t('review.foldedSecret', { label: t(entityKey(entity_type)) }) : source.slice(start, end)}
        </mark>
      ))
      cursor = end
    }
    nodes.push(source.slice(cursor))
  }

  return (
    <div className={css.comparison}>
      {projection.hasSpanMismatch ? <div role="alert" className={css.bannerWarn}>{t('review.spanMismatchNotice')}</div> : (
        <section>
          <strong>{t('review.beforeHeading')}</strong>
          <div className={css.preview}>{nodes}</div>
        </section>
      )}
      <section>
        <strong>{t('review.afterHeading')}</strong>
        <div className={css.preview}>{projection.masked}</div>
      </section>
    </div>
  )
}
