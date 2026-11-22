import type { AppState } from '@/store/types'
import {
  parseLegacyNumericPaneKey,
  parsePaneKey
} from '../../../../shared/workspace-layout/stable-pane-id'
import { layoutContainsLeafId } from '../../../../shared/workspace-layout/terminal-topology/terminal-pane-tree'
import type { AgentPaneThread } from './threads/activity-thread-types'

export function resolveActivityThreadTerminalTarget(
  state: Pick<AppState, 'tabsByWorktree' | 'terminalLayoutsByTabId'>,
  thread: AgentPaneThread,
  allowLegacyPaneKey = false
) {
  const tab = state.tabsByWorktree[thread.worktree.id]?.find(
    (candidate) => candidate.id === thread.tab.id && candidate.worktreeId === thread.worktree.id
  )
  const layout = state.terminalLayoutsByTabId[thread.tab.id]
  if (!tab || !layout?.root) {
    return null
  }
  const parsed = parsePaneKey(thread.paneKey)
  if (parsed) {
    return parsed.tabId === tab.id && layoutContainsLeafId(layout.root, parsed.leafId)
      ? { tab, layout, leafId: parsed.leafId }
      : null
  }
  // A legacy numeric key has no durable split identity. Only a sole leaf is unambiguous.
  if (
    allowLegacyPaneKey &&
    layout.root.type === 'leaf' &&
    (thread.paneKey === tab.id || parseLegacyNumericPaneKey(thread.paneKey)?.tabId === tab.id)
  ) {
    return { tab, layout, leafId: layout.root.leafId }
  }
  return null
}
