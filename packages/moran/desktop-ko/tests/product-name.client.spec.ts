/** 언어팩 사전에 upstream 제품 이름(dsh, Harness, DeepSeek)이 남지 않았는지. */
import { describe, expect, it } from 'vitest'
import { PRODUCT_NAME_EXEMPT, englishIsFine, hasProductName } from '../scripts/checks.ts'
import { koDictionaries } from '../src/client/dicts/index.ts'

describe('hasProductName', () => {
  it.each(['DSH를 다시 시작하세요', '$DSH_HOME/.env', 'dsh web', 'dsh-doc 스킬', 'dsh plugin add', 'Harness 페이지', 'DeepSeek 계정'])('rejects %s', (text) => {
    expect(hasProductName('pluginManager', 'installGuideIdHint', text)).toBe(true)
  })

  it('accepts MoRanCode copy and only the listed exemptions', () => {
    expect(hasProductName('pluginManager', 'installGuideIdHint', 'morancode plugin add')).toBe(false)
    expect(hasProductName('shortcuts', 'web-document', 'dsh.keybindings.v1')).toBe(false)
    expect(hasProductName('shortcuts', 'other', 'dsh.keybindings.v1')).toBe(true)
  })

  it('does not pass an untranslated dsh command as fine English', () => {
    expect(englishIsFine('dsh')).toBe(false)
    expect(englishIsFine('MoRanCode')).toBe(true)
  })
})

describe('shipped dictionaries', () => {
  const entries = Object.entries(koDictionaries).flatMap(([ns, dict]) => Object.entries(dict).map(([key, text]) => ({ ns, key, text })))

  it('carry no product name outside the exemptions', () => {
    expect(entries.filter(({ ns, key, text }) => hasProductName(ns, key, text))).toEqual([])
  })

  it('still need every exemption', () => {
    const unused = Object.keys(PRODUCT_NAME_EXEMPT).filter(id => !entries.some(({ ns, key, text }) => `${ns}:${key}` === id && /dsh|harness|deepseek/i.test(text)))
    expect(unused).toEqual([])
  })

  it('leave out the install example, so the guide draws no example row', () => {
    expect(koDictionaries['pluginManager']?.['installGuideIdExample']).toBe('')
  })
})
