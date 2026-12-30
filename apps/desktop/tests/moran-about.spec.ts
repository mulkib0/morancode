/** About 본문: 앱 버전·발행자·저작권만 적고 기반 프로젝트는 적지 않는다(설치 페이지에 적는다). */
import { describe, expect, it } from 'vitest'
import { moranAboutCredits, moranAboutDetail } from '../src/moran/about.ts'
import { moranMessages } from '../src/moran/messages.ts'

describe('MoRanCode About', () => {
  it.each(['ko', 'en'] as const)('%s 본문과 credits에 DeepSeek Harness가 없다', (locale) => {
    const messages = moranMessages(locale).shell
    const detail = moranAboutDetail(messages, '1.0.53')
    expect(detail.split('\n')).toEqual([
      messages.aboutVersion.replace('{version}', 'R0053'), messages.aboutPublisher, messages.aboutCopyright,
    ])
    expect(`${detail}\n${moranAboutCredits(messages)}`).not.toMatch(/DeepSeek|Harness/u)
  })
})
