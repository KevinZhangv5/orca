import React, { useMemo } from 'react'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { ActivityThreadCollapseContext } from '@/components/activity/thread-list/activity-thread-collapse-context'
import type { SidebarAgentsListProps } from '../activity/sidebar/SidebarAgentsList'
import { ActivityPopoutAnchor } from './activity-popout'

const SidebarAgentsList = lazyWithRetry(() => import('../activity/sidebar/SidebarAgentsList'))

export function useAgentsCollapseState(): {
  collapsedGroupKeys: ReadonlySet<string>
  onToggleGroupCollapse: (groupKey: string) => void
} {
  // Retain collapse state and scroll geometry across Agents-list unmounts.
  const [collapsedGroupKeys, setCollapsedGroupKeys] = React.useState<ReadonlySet<string>>(
    () => new Set()
  )
  return useMemo(
    () => ({
      collapsedGroupKeys,
      onToggleGroupCollapse: (groupKey: string) =>
        setCollapsedGroupKeys((prev) => {
          const next = new Set(prev)
          if (next.has(groupKey)) {
            next.delete(groupKey)
          } else {
            next.add(groupKey)
          }
          return next
        })
    }),
    [collapsedGroupKeys]
  )
}

export function SidebarActivityPopout({
  anchorLeft,
  showList,
  collapseState,
  listProps
}: {
  anchorLeft: number
  showList: boolean
  collapseState: {
    collapsedGroupKeys: ReadonlySet<string>
    onToggleGroupCollapse: (groupKey: string) => void
  }
  listProps: SidebarAgentsListProps
}): React.JSX.Element {
  return (
    <>
      <ActivityPopoutAnchor left={anchorLeft} />
      {showList && (
        <React.Suspense fallback={null}>
          <ActivityThreadCollapseContext.Provider value={collapseState}>
            <SidebarAgentsList {...listProps} />
          </ActivityThreadCollapseContext.Provider>
        </React.Suspense>
      )}
    </>
  )
}
