/** 마을의 두 아이콘 세트: 프리뷰의 픽셀 아이콘(`icon()`)과 선 아이콘(`sym()`). 둘 다 글자 옆에 붙는 장식이라 읽히지 않는다. */
import type { ReactNode } from 'react'
import { PIXEL_ART, PIXEL_SHAPES, type PixelArtName, type PixelShapeName } from './pixel-art.ts'

/** 픽셀 아이콘 이름. */
export type PixelIconName = PixelArtName | PixelShapeName

/**
 * 픽셀 아이콘. 그림 아이콘은 제 색으로, 모양 아이콘은 글자색으로 칠한다.
 * @param props - 이름과 한 변 크기(px).
 * @returns 장식 SVG.
 */
export function PixelIcon({ name, size = 22, className }: { name: PixelIconName; size?: number; className?: string }): ReactNode {
  const art = name in PIXEL_ART ? PIXEL_ART[name as PixelArtName] : null
  const box = art?.size ?? 16
  return (
    <svg className={className} aria-hidden="true" width={size} height={size} viewBox={`0 0 ${box} ${box}`} shapeRendering="crispEdges">
      {art === null
        ? <path fill="currentColor" d={PIXEL_SHAPES[name as PixelShapeName]} />
        : art.layers.map(([color, d]) => <path key={color} fill={color} d={d} />)}
    </svg>
  )
}

/** 선 아이콘(24칸, 1.65 굵기)의 path. */
const LINE_PATHS = {
  chat: 'M4 4h16v13H9l-5 4z M8 9h8m-8 4h5',
  split: 'M3 4h18v16H3z M3 12h18',
  village: 'M3 21V5h3v3h3V5h2v6h2V5h2v3h3V5h3v16z M10 21v-4a2 2 0 0 1 4 0v4',
  down: 'm6 10 6 6 6-6',
  right: 'm9 5 7 7-7 7',
  check: 'm4 12 5 5L20 6',
  plus: 'M12 4v16M4 12h16',
  minus: 'M4 12h16',
  locate: 'M3 12h4m10 0h4M12 3v4m0 10v4M5 12a7 7 0 1 0 14 0a7 7 0 1 0-14 0 M11 12h2',
  map: 'm2 6 7-3 7 3 6-3v15l-6 3-7-3-7 3zm7-3v15m7-12v15',
  hint: 'M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0M9 9a3 3 0 1 1 5 2L12 13v1m0 3v.2',
  cross: 'M5 5l14 14M5 19 19 5',
} as const

/** 선 아이콘 이름. */
export type LineIconName = keyof typeof LINE_PATHS

/**
 * 선 아이콘(프리뷰 `sym()`).
 * @param props - 이름과 한 변 크기(px).
 * @returns 장식 SVG.
 */
export function LineIcon({ name, size = 17 }: { name: LineIconName; size?: number }): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.65"
      strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
      <path d={LINE_PATHS[name]} />
    </svg>
  )
}
