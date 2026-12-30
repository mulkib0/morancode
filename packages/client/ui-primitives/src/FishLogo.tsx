import type { IconProps } from './icons/props.ts'

/** Native viewBox of {@link FISH_LOGO_PATH} (width and height in user units). */
export const FISH_LOGO_VIEWBOX = { width: 23.16, height: 17.04 }

/**
 * The MoRanCode mark silhouette (five dots joined in an M) as fill path data, exported for consumers that compose
 * their own svg (entrance effects, masks) around the same geometry.
 */
export const FISH_LOGO_PATH = 'M2.103 14.934L2.103 2.489L3.826 2.489L3.826 14.934ZM3.493 1.809L12.109 8.51L11.051 9.87L2.435 3.169ZM11.051 8.51L19.667 1.809L20.725 3.169L12.109 9.87ZM21.057 2.489L21.057 14.934L19.334 14.934L19.334 2.489ZM0.475 2.489A2.489 2.489 0 1 1 5.453 2.489A2.489 2.489 0 1 1 0.475 2.489ZM9.091 9.19A2.489 2.489 0 1 1 14.069 9.19A2.489 2.489 0 1 1 9.091 9.19ZM17.707 2.489A2.489 2.489 0 1 1 22.685 2.489A2.489 2.489 0 1 1 17.707 2.489ZM0.858 14.934A2.106 2.106 0 1 1 5.07 14.934A2.106 2.106 0 1 1 0.858 14.934ZM18.09 14.934A2.106 2.106 0 1 1 22.302 14.934A2.106 2.106 0 1 1 18.09 14.934Z'

/**
 * Render the brand mark fallback (the MoRanCode M mark; the export keeps its historical name).
 * @param props.size - width in px (default 24; height keeps the 23.16:17.04 ratio).
 * @param props.className - extra class for layout placement.
 * @returns the logo svg (aria-hidden; pair with the wordmark for accessibility).
 */
export function FishLogo({ size = 24, className }: IconProps) {
  return (
    <svg
      width={size}
      height={(size * FISH_LOGO_VIEWBOX.height) / FISH_LOGO_VIEWBOX.width}
      className={className}
      viewBox={`0 0 ${FISH_LOGO_VIEWBOX.width} ${FISH_LOGO_VIEWBOX.height}`}
      fill="none"
      aria-hidden="true"
    >
      <path d={FISH_LOGO_PATH} fill="currentColor" />
    </svg>
  )
}
