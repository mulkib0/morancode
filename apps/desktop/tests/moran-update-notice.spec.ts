/** 새 버전 알림: 버전 비교, 자동 확인 간격, 메뉴 확인의 세 결과. */
import { describe, expect, it, vi } from 'vitest'
import { MORAN_LATEST_VERSION_URL, moranLatestVersionUrl } from '../src/moran/config.ts'
import { moranMessages } from '../src/moran/messages.ts'
import { MORAN_UPDATE_CHECK_INTERVAL_MS, createMoranUpdateNotice, newerMoranVersion } from '../src/moran/update-notice.ts'

describe('newerMoranVersion', () => {
  it('returns only a strictly newer valid version', () => {
    expect(newerMoranVersion('1.0.52\n', '1.0.51')).toBe('1.0.52')
    expect(newerMoranVersion('1.0.51', '1.0.51')).toBeUndefined()
    expect(newerMoranVersion('1.0.50', '1.0.51')).toBeUndefined()
    expect(newerMoranVersion('1.0.100', '1.0.51')).toBe('1.0.100')
    expect(newerMoranVersion('1.1.0', '1.0.51')).toBe('1.1.0')
    expect(newerMoranVersion('1.0.51', '1.0.51-rc.1')).toBe('1.0.51')
    expect(newerMoranVersion('<html>not found</html>', '1.0.51')).toBeUndefined()
    expect(newerMoranVersion('1.0.52', 'dev')).toBeUndefined()
    // VERSION 파일은 계속 내부 버전을 쓴다.
    expect(newerMoranVersion('R0052', '1.0.51')).toBeUndefined()
    expect(newerMoranVersion('1.0.052', '1.0.51')).toBeUndefined()
  })
})

function harness(replies: Array<string | number | Response | Error>, automatic = true) {
  let time = 0
  const show = vi.fn((_options: { message?: string; buttons?: string[] }) => Promise.resolve({ response: 0, checkboxChecked: false }))
  const openExternal = vi.fn(() => Promise.resolve())
  const fetchImpl = vi.fn(() => {
    const next = replies.shift()
    if (next === undefined || next instanceof Error) return Promise.reject(next ?? new Error('offline'))
    if (next instanceof Response) return Promise.resolve(next)
    return Promise.resolve(typeof next === 'number' ? new Response('', { status: next }) : new Response(next))
  })
  const notice = createMoranUpdateNotice({ currentVersion: '1.0.51', show, messages: () => moranMessages('ko').shell,
    openExternal, automatic, fetchImpl, now: () => time })
  return { notice, show, openExternal, fetchImpl, advance: (ms: number) => { time += ms } }
}

describe('MoRan update notice', () => {
  it('checks the VERSION file at most once per six hours and offers the download page for a newer version', async () => {
    const h = harness(['1.0.52', '1.0.52', '1.0.53'])
    await h.notice.check()
    expect(h.fetchImpl).toHaveBeenCalledWith('https://dl.moran.school/releases/desktop/latest/VERSION', expect.anything())
    expect(h.show).toHaveBeenCalledTimes(1)
    expect(h.show.mock.calls[0]?.[0]).toMatchObject({ message: '새 버전이 나왔어요: R0052', buttons: ['다운로드 페이지 열기', '나중에'] })
    expect(h.openExternal).toHaveBeenCalledWith('https://dl.moran.school/releases/desktop/latest/')
    await h.notice.check()
    expect(h.fetchImpl).toHaveBeenCalledTimes(1)
    h.advance(MORAN_UPDATE_CHECK_INTERVAL_MS)
    await h.notice.check()
    // 같은 버전은 한 실행에 한 번만 알린다.
    expect(h.show).toHaveBeenCalledTimes(1)
    h.advance(MORAN_UPDATE_CHECK_INTERVAL_MS)
    await h.notice.check()
    expect(h.show).toHaveBeenCalledTimes(2)
  })

  it('shows only the revision even when VERSION has a publication date', async () => {
    const h = harness([new Response('1.0.147', { headers: { 'Last-Modified': 'Fri, 25 Dec 2026 15:00:00 GMT' } })])
    await h.notice.prompt()
    expect(h.show.mock.calls[0]?.[0]).toMatchObject({ message: '새 버전이 나왔어요: R0147' })
  })

  it('stays silent on automatic failures and when automatic checks are off', async () => {
    const failing = harness([404])
    await failing.notice.check()
    expect(failing.show).not.toHaveBeenCalled()
    const off = harness(['1.0.52'], false)
    await off.notice.check()
    expect(off.fetchImpl).not.toHaveBeenCalled()
  })

  it('answers the menu check with current, failed or available', async () => {
    const current = harness(['1.0.51'])
    await current.notice.prompt()
    expect(current.show.mock.calls[0]?.[0]).toMatchObject({ message: '최신 버전을 쓰고 있어요.', detail: '현재 버전: R0051' })
    const failed = harness([new Error('offline')])
    await failed.notice.prompt()
    expect(failed.show.mock.calls[0]?.[0]).toMatchObject({ message: '업데이트를 확인하지 못했어요. 인터넷 연결을 확인한 뒤 다시 시도하세요.' })
    const available = harness(['1.0.52'], false)
    await available.notice.prompt()
    expect(available.show.mock.calls[0]?.[0]).toMatchObject({ message: '새 버전이 나왔어요: R0052' })
  })
})

describe('moranLatestVersionUrl', () => {
  it('격리 실행이 준 절대 http(s) 주소를 쓰고, 없거나 잘못되면 기본 주소를 쓴다', () => {
    expect(moranLatestVersionUrl({ MORAN_UPDATE_VERSION_URL: 'http://127.0.0.1:47161/desktop/VERSION' })).toBe('http://127.0.0.1:47161/desktop/VERSION')
    expect(moranLatestVersionUrl({})).toBe(MORAN_LATEST_VERSION_URL)
    expect(moranLatestVersionUrl({ MORAN_UPDATE_VERSION_URL: 'file:///etc/passwd' })).toBe(MORAN_LATEST_VERSION_URL)
    expect(moranLatestVersionUrl({ MORAN_UPDATE_VERSION_URL: 'not a url' })).toBe(MORAN_LATEST_VERSION_URL)
  })
})
