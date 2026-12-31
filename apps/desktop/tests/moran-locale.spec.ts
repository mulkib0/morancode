import { describe, expect, it } from 'vitest'
import { en, ko, zh, ja, resolveDesktopLocale, resolveDesktopStartupLocale } from '../src/locale.ts'
import { readInstallerLocales } from '../scripts/installer-locales.mjs'

/** Named placeholders of one message, sorted. */
const placeholders = (text: string): string[] => (text.match(/\{\w+\}/gu) ?? []).sort()

describe('MoRan Korean shell dictionary', () => {
  it('ships every English key with the same placeholders', () => {
    expect(Object.keys(ko)).toEqual(Object.keys(en))
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      expect(placeholders(ko[key]), key).toEqual(placeholders(en[key]))
      expect(ko[key], key).not.toMatch(/DeepSeek|Harness|\bDSH\b/u)
    }
  })

  it('starts in Korean unless a supported language was chosen', () => {
    expect(resolveDesktopStartupLocale(null, ['en-US', 'ja-JP']).id).toBe('ko')
    expect(resolveDesktopStartupLocale(null, []).id).toBe('ko')
    expect(resolveDesktopStartupLocale('it', ['en-US']).id).toBe('ko')
    expect(resolveDesktopStartupLocale('ko', ['en-US']).id).toBe('ko')
    expect(resolveDesktopStartupLocale('en', ['ko-KR']).id).toBe('en')
    expect(resolveDesktopLocale('ko-KR').id).toBe('ko')
    expect(resolveDesktopLocale('it-IT').id).toBe('ko')
  })

  it('uses the Korean canonical copy', () => {
    const { messages } = resolveDesktopLocale('ko')
    expect(messages.quitApplication).toBe('MoRanCode 종료')
    expect(messages.aboutMenu).toBe('MoRanCode 정보')
    expect(messages.startupFailed).toBe('MoRanCode를 시작할 수 없어요')
  })

  it('names MoRanCode and the installed command morancode in every shipped dictionary', () => {
    for (const id of ['en', 'zh', 'ja', 'es', 'fr', 'de', 'ru', 'pt', 'ko']) {
      for (const [key, text] of Object.entries(resolveDesktopLocale(id).messages)) {
        expect(text, `${id}.${key}`).not.toMatch(/DeepSeek Harness|\bDSH\b|\bdsh\b|\bHarness\b/u)
        expect(text, `${id}.${key}`).not.toContain('MoRanCode Desktop')
      }
    }
    const english = resolveDesktopLocale('en').messages
    expect(english.quitApplication).toBe('Quit MoRanCode')
    expect(english.aboutMenu).toBe('About MoRanCode')
    // 사전 본문이 곧 보이는 문구다(tests/moran-command.spec.ts).
    expect(en.cliCommandMenu).toBe('Manage morancode Command…')
    expect(english.cliCommandMenu).toBe('Manage morancode Command…')
    expect(resolveDesktopLocale('zh').messages.quitApplication).toBe(zh.quitApplication)
    expect(resolveDesktopLocale('ja').messages.aboutProduct).toBe('MoRanCode')
    expect(ja.aboutProduct).toBe('MoRanCode')
  })
})

describe('MoRan Korean installer', () => {
  it('ships Korean installer copy with English keys and placeholders', () => {
    const korean = readInstallerLocales().find(locale => locale.id === 'ko_KR')
    expect(korean?.nsisLanguage).toBe('KOREAN')
    expect(korean?.strings.INSTALLER_INSTALL).toBe('지금 설치')
    for (const text of Object.values(korean?.strings ?? {})) expect(text).not.toMatch(/DeepSeek|Harness/u)
  })
})
