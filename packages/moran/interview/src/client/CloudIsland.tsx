import type { ReactNode } from 'react'
import { IconChevronRightOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import css from './CloudIsland.module.css'

interface IslandProps {
  title: string
  detail: ReactNode
  label: string
  pose: 'invite' | 'ask' | 'review'
  disabled?: boolean
  onClick: () => void
  testId: string
}

/**
 * Show Momo's current question and the next action in the resident composer.
 * @param props - Interview copy, illustration frame and action.
 * @returns A responsive strip whose artwork never intercepts input.
 */
export function CloudIsland({ title, detail, label, pose, disabled, onClick, testId }: IslandProps) {
  return (
    <section className={css.island} data-testid="moran-interview-island" data-pose={pose}>
      <div className={css.scene} aria-hidden="true" />
      <div className={css.message}>
        <strong title={title}>{title}</strong>
        <div className={css.detail}>{detail}</div>
      </div>
      <button type="button" className={css.action} data-testid={testId} disabled={disabled} onClick={onClick}>
        {label}
        <IconChevronRightOutlineRegular size={14} aria-hidden="true" />
      </button>
      <div className={css.character} aria-hidden="true"><span className={css.momo} /></div>
    </section>
  )
}
