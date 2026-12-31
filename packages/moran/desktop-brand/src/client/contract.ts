/** Props composition of the MoRanCode brand occupants. */
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'

/** Version the settings row shows; resolved by the plugin entry, not by the row. */
export type MoranVersionInjected = {
  /** MoRanCode display version (`apps/desktop/scripts/moran-app.mjs` `MORAN_DISPLAY_VERSION`, fixed at build). */
  appVersion: string
}

/** Full props of the app version row (reuses the `settings` namespace's `general.currentVersion`). */
export type MoranAppVersionRowProps =
  PropsRuntime<'settings.general.item'> & PropsLocale<'settings'> & InjectFace<MoranVersionInjected>
