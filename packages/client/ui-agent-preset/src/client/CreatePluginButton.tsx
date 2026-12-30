/** Create a plugin through the existing Creator flow from the Plugins page toolbar. */
import { useEffect } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import { Button, IconAgentPresetOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { CreatePluginMenuItemInjected } from './CreatePluginMenuItem.tsx'

type CreatePluginButtonProps = PropsRuntime<'plugins.toolbar.actions'>
  & PropsLocale<'settings.agentPreset'> & InjectFace<CreatePluginMenuItemInjected>

/**
 * Open Creator without sending a message, from a button beside Add plugin.
 * @param props - locale, roster, navigation callback and the toolbar's classes.
 * @returns the button, disabled until the roster answers, or nothing when the roster has no Creator mode.
 */
export function CreatePluginButton({
  t, useAgentPresets, load, startCreatorDraft, buttonClassName, labelClassName,
}: CreatePluginButtonProps) {
  const roster = useAgentPresets(state => state)
  const enabled = roster.status === 'ready' && roster.options.some(option => option.id === 'cordis')
  useEffect(() => { void load() }, [load])

  // The Add plugin menu keeps the row that explains a configuration without Creator.
  if (roster.status === 'unavailable' || (roster.status === 'ready' && !enabled)) return null
  return (
    <Tooltip label={t('createPluginDescription')} side="bottom" delayMs={500} focusDelayMs={500} portal disabled={!enabled}>
      <Button variant="outline" size="sm" className={buttonClassName} icon={<IconAgentPresetOutlineRegular size={14} />}
        aria-label={t('createPluginShort')} disabled={!enabled} onClick={startCreatorDraft}>
        <span className={labelClassName}>{t('createPluginShort')}</span>
      </Button>
    </Tooltip>
  )
}
