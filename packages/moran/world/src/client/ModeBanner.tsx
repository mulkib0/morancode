import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import bannerUrl from './assets/mode-banner.webp'
import css from './ModeBanner.module.css'

type ModeBannerProps = PropsRuntime<'conversation.hero.modeBanner'>
  & PropsLocale<'moran-world'>
  & InjectFace<{ openVillage: () => void }>

/**
 * 새 대화에서 작업 도구를 바꾸지 않고 마을로 들어간다.
 * @param props - 메뉴 닫기, 마을 열기와 문구.
 * @returns 구름섬 그림이 있는 메뉴 항목.
 */
export function ModeBanner({ closeMenu, openVillage, t }: ModeBannerProps) {
  return (
    <button type="button" role="menuitem" className={css.banner} onClick={() => {
      closeMenu()
      openVillage()
    }}>
      <img src={bannerUrl} alt="" draggable={false} />
      <span className={css.name}>{t('mode.name')}</span>
      <span className={css.hint}>{t('mode.hint')}</span>
    </button>
  )
}
