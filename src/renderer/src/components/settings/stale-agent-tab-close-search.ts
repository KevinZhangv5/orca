import { translate } from '@/i18n/i18n'
import { searchKeywords } from './search/settings-search-keywords'

export const STALE_AGENT_TAB_CLOSE_SETTING_ID = 'stale-agent-tab-close'

export function getStaleAgentTabCloseSearchEntry() {
  return {
    id: STALE_AGENT_TAB_CLOSE_SETTING_ID,
    title: translate(
      'settings.agents.staleTabClose.title',
      'Automatically close inactive agent tabs'
    ),
    description: translate(
      'settings.agents.staleTabClose.description',
      'Close completed background agent tabs after this many days of inactivity. Enter 0 to disable.'
    ),
    keywords: searchKeywords([
      {
        key: 'settings.agents.staleTabClose.keywords',
        fallback: 'stale agent tabs, cleanup, expiry, retention'
      }
    ])
  }
}
