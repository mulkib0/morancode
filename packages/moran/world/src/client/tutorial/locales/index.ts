/**
 * 바이브코딩 첫걸음(튜토리얼) 문구 묶음. 마을 사전(`moran-world`)에 언어별로 합쳐 등록한다. ko가 확정 문구이자 기준 키다.
 */
import { de } from './de.ts'
import { en } from './en.ts'
import { es } from './es.ts'
import { fr } from './fr.ts'
import { ja } from './ja.ts'
import { ko } from './ko.ts'
import { pt } from './pt.ts'
import { ru } from './ru.ts'
import { zh } from './zh.ts'

/** 튜토리얼 문구 키. */
export type TutorialKey = keyof typeof ko

/** 한 언어의 튜토리얼 문구. */
export type TutorialDict = Readonly<Record<TutorialKey, string>>

/** 언어별 튜토리얼 문구(마을 사전과 같은 아홉 언어). */
export const TUTORIAL_DICTS: Readonly<Record<'zh' | 'en' | 'ko' | 'ja' | 'es' | 'fr' | 'de' | 'ru' | 'pt', TutorialDict>> = {
  zh, en, ko, ja, es, fr, de, ru, pt,
}
