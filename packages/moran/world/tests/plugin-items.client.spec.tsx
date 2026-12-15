/** 플러그인 화면 ‘마을 플러그인’ 묶음의 두 줄: 그림 칸을 줄 컴포넌트가 직접 그리고, 마을을 꺼도 다시 켜는 단추가 남는다. */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { GreenhouseItemProps, TownItemProps } from '../src/client/contract.ts'
import { GreenhouseItem, TownItem } from '../src/client/Exhibit.tsx'
import { ko } from '../src/client/locales.ts'

type View = 'summary' | 'value' | 'page' | 'icon'
const t = (key: string): string => (ko as Record<string, string>)[key] ?? key
const hook = <T,>(value: T) => <R,>(select: (value: T) => R): R => select(value)
const noop = (): void => undefined

const greenhouse = (view: View, on: boolean, village: boolean): string => renderToStaticMarkup(
  <GreenhouseItem {...{ view, t, useOn: hook(on), useBusy: hook(false), useVillage: hook(village), image: '/greenhouse.webp', setOn: noop, goToGreenhouse: noop } as GreenhouseItemProps} />,
)
const town = (view: View, on: boolean): string => renderToStaticMarkup(
  <TownItem {...{ view, t, useOn: hook(on), setOn: noop, openVillage: noop } as TownItemProps} />,
)

describe('village plugin rows', () => {
  it('draw their own pictures in the card icon place', () => {
    expect(greenhouse('icon', false, true)).toContain('src="/greenhouse.webp"')
    expect(town('icon', true)).toContain('data-world-item-icon')
    expect(town('icon', true)).toContain('<svg')
  })

  it('offer the village view and switch while on, and only the switch while off', () => {
    const on = town('value', true)
    expect(on).toContain(ko['town.view'])
    expect(on).toContain(`aria-label="${ko['town.offLabel']}"`)
    const off = town('value', false)
    expect(off).not.toContain(ko['town.view'])
    expect(off).toContain(`aria-label="${ko['town.onLabel']}"`)
    expect(town('summary', false)).toBe(ko['town.summary'])
  })

  it('hide the way to the greenhouse while the village is off, keeping its switch', () => {
    expect(greenhouse('value', true, true)).toContain(ko['greenhouse.goTo'])
    const villageOff = greenhouse('value', true, false)
    expect(villageOff).not.toContain(ko['greenhouse.goTo'])
    expect(villageOff).toContain(`aria-label="${ko['greenhouse.offLabel']}"`)
  })

  it('describe the greenhouse without the square while the village is off', () => {
    expect(greenhouse('summary', true, true)).toBe(ko['greenhouse.summary'])
    expect(greenhouse('summary', false, false)).toBe(ko['greenhouse.summaryNoVillage'])
    expect(greenhouse('page', true, false)).toContain(ko['greenhouse.summaryNoVillage'])
    expect(ko['greenhouse.summaryNoVillage']).not.toContain('광장')
  })
})
