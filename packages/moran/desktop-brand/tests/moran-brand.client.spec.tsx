// @vitest-environment jsdom
/** MoRanCode 브랜드 표시와 설정 정보 줄이 그리는 것. */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { HeroFramePassThrough, MoranBrandMark, MoranBrandName, MoranHeroMark } from '../src/client/Brand.tsx'
import { apply as applyBrandPlugin, inject as brandInject } from '../src/client/index.ts'
import type { MoranAppVersionRowProps } from '../src/client/contract.ts'
import { MARK_STROKE } from '../src/client/logo-paths.ts'
import { MoranAppVersionRow } from '../src/client/SettingsRows.tsx'
import { WELCOME_NOTICE_CSS } from '../src/client/welcome-notice-style.ts'

afterEach(cleanup)

/** 사전 하나로 `{name}` 자리를 채우는 t. */
function translator(dictionary: Record<string, string>) {
  return (key: string, params: Record<string, string> = {}) =>
    (dictionary[key] ?? key).replace(/\{(\w+)\}/g, (_match, name: string) => params[name] ?? '')
}

describe('MoRanCode 로고', () => {
  it('사이드바 표시는 받은 크기의 정사각형이고 보조 기술에서 숨는다', () => {
    const { container } = render(<MoranBrandMark size={28} />)
    const svg = container.querySelector('svg')
    expect(svg?.getAttribute('width')).toBe('28')
    expect(svg?.getAttribute('height')).toBe('28')
    expect(svg?.getAttribute('aria-hidden')).toBe('true')
    expect(svg?.querySelectorAll('circle')).toHaveLength(5)
  })

  it('글자 로고는 MoRanCode라는 이름표를 가진 그림이다', () => {
    render(<MoranBrandName />)
    expect(screen.getByRole('img', { name: 'MoRanCode' })).toBeTruthy()
  })

  it('홈 표시는 받는 자리의 클래스와 크기를 그대로 쓴다', () => {
    const { container } = render(<MoranHeroMark size={34} className="hostFish" />)
    const svg = container.querySelector('svg')
    expect(svg?.getAttribute('width')).toBe('34')
    expect(svg?.getAttribute('class')).toContain('hostFish')
  })

  it('고래 자리 층은 본문을 장식 없이 그대로 넘긴다', () => {
    const { container } = render(<HeroFramePassThrough><p>본문</p></HeroFramePassThrough>)
    expect(container.innerHTML).toBe('<p>본문</p>')
  })
})

describe('설정 버전 줄', () => {
  it('앱 버전 줄은 settings 사전의 현재 버전 문구에 앱 버전을 넣는다', () => {
    const props = {
      t: translator({ 'general.currentVersion': '현재 버전: {version}' }),
      appVersion: 'R0147',
    } as Partial<MoranAppVersionRowProps> as MoranAppVersionRowProps
    render(<MoranAppVersionRow {...props} />)
    expect(screen.getByText('현재 버전: R0147')).toBeTruthy()
  })
})

describe('첫 실행 안내 꼴', () => {
  it('모든 규칙이 data-welcome-notice를 품은 대화상자에만 걸린다', () => {
    const rules = WELCOME_NOTICE_CSS.split('}').filter(rule => rule !== '')
    expect(rules).toHaveLength(5)
    for (const rule of rules) expect(rule.startsWith('[role="dialog"]:has([data-welcome-notice])')).toBe(true)
  })

  it('제목 앞 로고 마스크는 정본 M 선과 점 다섯 고리를 그린다', () => {
    const encoded = /url\("data:image\/svg\+xml,([^"]+)"\)/.exec(WELCOME_NOTICE_CSS)?.[1]
    const svg = decodeURIComponent(encoded ?? '')
    expect(svg).toContain(`d="${MARK_STROKE}"`)
    expect(svg.match(/<circle /g)).toHaveLength(5)
  })
})

describe('브랜드 플러그인 루트 의존성', () => {
  it('루트 inject는 slots와 locale만 요구하고 connection 없이도 기존 브랜드와 버전 줄을 올린다', () => {
    expect(brandInject).toEqual(['slots', 'locale'])
    const disposers: Array<() => void> = []
    const registered: Array<{ id?: string; order?: number; name: string }> = []
    const ctx = {
      effect: (fn: () => (() => void) | undefined) => {
        const stop = fn()
        if (typeof stop === 'function') disposers.push(stop)
        return () => {}
      },
      slots: {
        inject: (_slot: string, factory: () => unknown) => {
          const out = factory()
          if (typeof out === 'object' && out !== null && Symbol.iterator in out && typeof out[Symbol.iterator] === 'function') {
            for (const item of out as Iterable<unknown>) void item
          }
          return () => {}
        },
        register: (options: { id?: string; order?: number; name: string }) => {
          registered.push(options)
          return () => {}
        },
      },
      locale: {},
    }
    try {
      applyBrandPlugin(ctx as never)
      expect(registered.find(item => item.name === 'settings.general.item' && item.id === 'current-version')?.order).toBe(100)
      expect(registered.some(item => item.name === 'sidebar.brand.mark')).toBe(true)
    } finally {
      for (const stop of disposers) stop()
    }
  })
})
