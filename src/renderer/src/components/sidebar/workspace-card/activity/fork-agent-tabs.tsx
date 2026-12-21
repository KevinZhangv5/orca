import { useMemo } from 'react'
import { displayedTabOrder } from '@/components/bots/bot-home-tab-order'
import { SortableTabCloseButton } from '@/components/tab-bar/terminal-tabs/SortableTabCloseButton'
import { dispatchWorkspaceTabCommand } from '@/lib/workspace/tabs/workspace-tab-commands'
import { useAppStateValue } from '@/store/retained-views/app-state-view'
import type { Tab } from '../../../../../../shared/workspace-layout/tab-groups/tab-types'

function agentTabKey(tab: Tab): string | undefined {
  if (tab.contentType === 'terminal') {
    return tab.entityId
  }
  return tab.contentType === 'agent-session' ? tab.id : undefined
}

export function useForkAgentTabs(worktreeId: string, roots: readonly string[]) {
  const groups = useAppStateValue((s) => s.groupsByWorktree?.[worktreeId])
  const tabs = useAppStateValue((s) => s.unifiedTabsByWorktree?.[worktreeId])
  const projection = useAppStateValue((s) => s.agentStatusByPaneKey.projection)
  return useMemo(() => {
    const positions = new Map<string, number>()
    const tabIds = new Map<string, string>()
    const byId = new Map(tabs?.map((tab) => [tab.id, tab]))
    for (const group of groups ?? []) {
      const members = tabs?.filter((tab) => tab.groupId === group.id) ?? []
      for (const id of displayedTabOrder(group.tabOrder, members, worktreeId)) {
        const tab = byId.get(id)
        const key = tab && agentTabKey(tab)
        if (key) {
          positions.set(key, positions.size)
          tabIds.set(key, id)
        }
      }
    }
    const rank = (key: string) => positions.get(projection.row(key)?.tab.id ?? '') ?? positions.size
    return { roots: [...roots].sort((a, b) => rank(a) - rank(b)), tabIds }
  }, [groups, tabs, projection, roots, worktreeId])
}

export function ForkAgentTabClose({
  worktreeId,
  tabId,
  title
}: {
  worktreeId: string
  tabId: string
  title: string
}) {
  return (
    <span className="shrink-0 opacity-0 group-hover/compact-agent-row:opacity-100 focus-within:opacity-100">
      <SortableTabCloseButton
        isActive
        tabTitle={title}
        onClose={() =>
          dispatchWorkspaceTabCommand({
            type: 'close',
            target: { kind: 'tab', worktreeId, tabId }
          })
        }
      />
    </span>
  )
}
