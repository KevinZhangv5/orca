import {
  DEFAULT_STALE_AGENT_TAB_CLOSE_DAYS,
  MAX_STALE_AGENT_TAB_CLOSE_DAYS,
  resolveStaleAgentTabCloseDays
} from '../../../../shared/stale-agent-tab-close-days'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import { SearchableSetting } from './section-layout/SearchableSetting'
import { NumberField } from './form-controls/SettingsFormControls'
import { getStaleAgentTabCloseSearchEntry } from './stale-agent-tab-close-search'

type StaleAgentTabCloseSettingProps = {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void | Promise<void>
}

export function StaleAgentTabCloseSetting({
  settings,
  updateSettings
}: StaleAgentTabCloseSettingProps): React.JSX.Element {
  const entry = getStaleAgentTabCloseSearchEntry()
  const days = resolveStaleAgentTabCloseDays(settings.staleAgentTabCloseDays)

  return (
    <SearchableSetting {...entry}>
      <NumberField
        label={entry.title}
        description={entry.description}
        value={days}
        defaultValue={DEFAULT_STALE_AGENT_TAB_CLOSE_DAYS}
        min={0}
        max={MAX_STALE_AGENT_TAB_CLOSE_DAYS}
        integer
        rejectOutOfRange
        onChange={(value) => {
          if (value !== days) {
            void updateSettings({ staleAgentTabCloseDays: value })
          }
        }}
      />
    </SearchableSetting>
  )
}
