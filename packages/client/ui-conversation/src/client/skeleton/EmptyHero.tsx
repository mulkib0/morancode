// The composer remains in ConversationRoot so switching out of the blank-draft
// phase does not remount its textarea.

import { useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import {
  FISH_LOGO_PATH, FISH_LOGO_VIEWBOX, IconChevronDownOutlineRegular, IconFolderCloseRegular, IconFolderOpenRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import type { ConversationContentProps } from '../contract/slots.ts'
import css from './HeroShell.module.css'

/** The owner's locale seat type, passed to hero chrome as a plain prop. */
type HeroTranslate = ConversationContentProps['t']

/**
 * Basename label for the workspace chip (the shared derivation);
 * separator-only paths echo the raw cwd.
 * @param cwd - workspace directory path (non-empty).
 * @returns chip label.
 */
export function workspaceLabel(cwd: string): string {
  const base = workspaceTitleOf(cwd)
  return base !== '' ? base : cwd
}

/**
 * The workspace chip (folder + label + chevron), always interactive: before
 * the first message the workspace stays switchable — picking another one
 * moves the New Session flow to that workspace's blank session. Without a
 * label the chip renders its placeholder state: closed folder + the
 * "Choose workspace" call to action.
 * @param props.label - chip label (see {@link workspaceLabel}); omitted → placeholder.
 * @param props.menuOpen - menu expansion echo.
 * @param props.onClick - menu toggle.
 * @returns the chip button element.
 */
export function WorkspaceChip({ buttonRef, label, menuOpen = false, onClick, t }: {
  buttonRef?: RefObject<HTMLButtonElement>
  label?: string | undefined
  menuOpen?: boolean
  onClick?: () => void
  t: HeroTranslate
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      className={css.workspace}
      aria-label={t('hero.chooseWorkspace')}
      aria-haspopup="menu"
      aria-expanded={menuOpen}
      onClick={onClick}
    >
      {label === undefined
        ? <IconFolderCloseRegular className={css.folder} size={16} />
        : <IconFolderOpenRegular className={css.folder} size={16} />}
      <span className={css.workspaceLabel}>{label ?? t('hero.chooseWorkspace')}</span>
      <IconChevronDownOutlineRegular className={css.chevron} size={12} />
    </button>
  )
}

/** Hero chrome props. The workspace row rides the InputBar accessory hole, not here. */
export interface HeroShellProps {
  /** The owner's locale seat, passed down as a plain prop. */
  t: HeroTranslate
  /** Authorized renderer for the hero brand-mark slot. */
  renderSlot: ConversationContentProps['renderSlot']
  /** Overlay content after the stack (modals). */
  children?: ReactNode
}

/* Hover morph targets: the resting FISH_LOGO_PATH (the MoRanCode M mark)
   regenerated with its middle dot moved up or down and the two upper dots
   moved slightly the other way. Each target keeps the same command
   structure (four stroke quads, five two-arc circles) so SMIL can
   interpolate `d` between them. */
const HERO_SWIM_UP_PATH =
  'M2.103 14.934L2.103 2.925L3.826 2.925L3.826 14.934ZM3.398 2.18L12.014 7.201L11.146 8.69L2.53 3.669ZM11.146 7.201L19.762 2.18L20.63 3.669L12.014 8.69ZM21.057 2.925L21.057 14.934L19.334 14.934L19.334 2.925ZM0.475 2.925A2.489 2.489 0 1 1 5.453 2.925A2.489 2.489 0 1 1 0.475 2.925ZM9.091 7.946A2.489 2.489 0 1 1 14.069 7.946A2.489 2.489 0 1 1 9.091 7.946ZM17.707 2.925A2.489 2.489 0 1 1 22.685 2.925A2.489 2.489 0 1 1 17.707 2.925ZM0.858 14.934A2.106 2.106 0 1 1 5.07 14.934A2.106 2.106 0 1 1 0.858 14.934ZM18.09 14.934A2.106 2.106 0 1 1 22.302 14.934A2.106 2.106 0 1 1 18.09 14.934Z'
const HERO_SWIM_DOWN_PATH =
  'M2.103 14.934L2.103 2.154L3.826 2.154L3.826 14.934ZM3.55 1.522L12.166 9.516L10.994 10.779L2.378 2.786ZM10.994 9.516L19.61 1.522L20.782 2.786L12.166 10.779ZM21.057 2.154L21.057 14.934L19.334 14.934L19.334 2.154ZM0.475 2.154A2.489 2.489 0 1 1 5.453 2.154A2.489 2.489 0 1 1 0.475 2.154ZM9.091 10.147A2.489 2.489 0 1 1 14.069 10.147A2.489 2.489 0 1 1 9.091 10.147ZM17.707 2.154A2.489 2.489 0 1 1 22.685 2.154A2.489 2.489 0 1 1 17.707 2.154ZM0.858 14.934A2.106 2.106 0 1 1 5.07 14.934A2.106 2.106 0 1 1 0.858 14.934ZM18.09 14.934A2.106 2.106 0 1 1 22.302 14.934A2.106 2.106 0 1 1 18.09 14.934Z'

/**
 * The hero mark (34px wide), static at rest. Hovering sways it in place
 * (CSS, on the hitbox hover) while the shape itself morphs — SMIL
 * interpolates `d` through the up and down targets on the same 1.6s period,
 * so the middle of the M bobs. Decorative — hidden from the accessibility tree;
 * reduced motion keeps the static filled logo on hover (sampled at
 * mouseenter; a mid-hover preference change takes effect on the next enter).
 * @param props.hovering - driven by the hitbox parent's pointer state.
 * @returns the fish svg element.
 */
function HeroFish({ hovering }: { hovering: boolean }) {
  return (
    <svg
      className={css.fish}
      width={34}
      height={(34 * FISH_LOGO_VIEWBOX.height) / FISH_LOGO_VIEWBOX.width}
      viewBox={`0 0 ${FISH_LOGO_VIEWBOX.width} ${FISH_LOGO_VIEWBOX.height}`}
      fill="none"
      aria-hidden="true"
    >
      <path d={FISH_LOGO_PATH} fill="currentColor">
        {hovering && (
          <animate
            attributeName="d"
            values={`${FISH_LOGO_PATH};${HERO_SWIM_UP_PATH};${FISH_LOGO_PATH};${HERO_SWIM_DOWN_PATH};${FISH_LOGO_PATH}`}
            keyTimes="0;0.35;0.55;0.75;1"
            calcMode="spline"
            keySplines="0.45 0 0.55 1;0.45 0 0.55 1;0.45 0 0.55 1;0.45 0 0.55 1"
            dur="1.6s"
            repeatCount="indefinite"
          />
        )}
      </path>
    </svg>
  )
}

/**
 * Render the hero chrome (headline only; no composer, no workspace row).
 * @param props - see {@link HeroShellProps}.
 * @returns the centered hero element tree.
 */
export function HeroShell({ t, renderSlot, children }: HeroShellProps) {
  const [hovering, setHovering] = useState(false)
  return (
    <div className={css.root}>
      <div className={css.stack}>
        <div className={css.headline}>
          {/* figma 34:10412: fish 34×25 leading the headline, gap 10. */}
          <span
            className={css.fishHitbox}
            onPointerEnter={(event) => {
              if (event.pointerType !== 'touch'
                && window.matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference)').matches) {
                setHovering(true)
              }
            }}
            onPointerLeave={() => { setHovering(false) }}
          >
            {renderSlot('conversation.hero.brand.mark', { size: 34, className: css.fish }, {
              fallback: <HeroFish hovering={hovering} />,
            })}
          </span>
          <span className={css.titleGroup}>
            {/* Own element: keeps the headline text addressable apart from the badge. */}
            <span>{t('hero.headline')}</span>
            {/* MoRan: 배지 글자 뒤 깜빡이는 커서(사용자 디자인 세션, 시안 39). */}
            <span className={css.previewBadge}>
              {t('hero.preview')}
              <span className={css.previewCursor} aria-hidden="true" />
            </span>
          </span>
        </div>
        <div className={css.body}>
          {/* The composer remains mounted outside this component. */}
        </div>
      </div>
      {children}
    </div>
  )
}
