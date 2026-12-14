/**
 * 레일 칸 `world`의 아이콘(프리뷰 `village`, 붉은 빛). 칸을 누르면 셸이 마을 화면을 고르고, 이미 마을이면 셸은 아무것도
 * 하지 않으므로 이 아이콘이 칸 단추의 click을 먼저 받아 마지막 작업 화면으로 돌려보낸다(키보드로 눌러도 같다).
 */
import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import type { WorldRailIconProps } from './contract.ts'
import { LineIcon } from './icons.tsx'
import css from './RailIcon.module.css'

/**
 * 마을 칸 아이콘.
 * @param props - 셸이 정한 크기·선택 상태와 마을에서 나가는 동작.
 * @returns 아이콘.
 */
export function WorldRailIcon({ size, active, leaveWorld }: WorldRailIconProps): ReactNode {
  const anchor = useRef<HTMLSpanElement>(null)
  const latest = useRef({ active, leaveWorld })
  latest.current = { active, leaveWorld }
  useEffect(() => {
    const tile = anchor.current?.closest('button')
    if (tile == null) return
    const onClick = (event: MouseEvent): void => {
      if (!latest.current.active) return
      event.stopPropagation()
      latest.current.leaveWorld()
    }
    tile.addEventListener('click', onClick, true)
    return () => { tile.removeEventListener('click', onClick, true) }
  }, [])
  return (
    <span ref={anchor} className={css.icon}>
      <LineIcon name="village" size={size + 1} />
    </span>
  )
}
