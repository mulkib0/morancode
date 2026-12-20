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
  folder: 'M3 5h6l2 2h10v13H3z',
  book: 'M12 6c-3-2-6-2-10-1v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1v14',
  layers: 'm12 3 10 5-10 5-10-5zM2 12l10 5 10-5M2 16l10 5 10-5',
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
  list: 'M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1',
  left: 'M15 5l-7 7 7 7',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  up: 'm5 12 7-7 7 7M12 5v15',
  bulb: 'M9 18h6m-5 3h4M9 15c0-2-3-2.8-3-7a6 6 0 1 1 12 0c0 4.2-3 5-3 7z',
  external: 'M14 3h7v7m0-7L10 14m0-9H4v15h15v-6',
  eye: 'M2 12q10-16 20 0-10 16-20 0m13 0a3 3 0 1 0-6 0 3 3 0 1 0 6 0',
  play: 'M6 4v16l13-8z',
  reset: 'M3 4v6h6M4 9a8.5 8.5 0 1 1 0 7',
  pause: 'M8 5v14m8-14v14',
  home: 'M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10',
  pin: 'M12 21s-6-5.4-6-10a6 6 0 1 1 12 0c0 4.6-6 10-6 10zm0-7a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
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
