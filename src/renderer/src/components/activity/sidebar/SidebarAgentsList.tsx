import React, { useCallback, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { useAppStore } from '@/store'
import { getFocusedAgentPaneKeyForWorktree } from '../../sidebar/workspace-card/activity/focused-agent-row-highlight'
import { SidebarActivityBadge } from './sidebar-activity-badge'
import { activityThreadStatusId } from '@/components/activity/threads/activity-thread-presentation'
import { useTranslate } from '@/i18n/use-translate'

import { hasActivityThreadWorkspace } from '../thread-list/activity-thread-actions'
import { useActivityThreadActionBindings } from '../thread-list/use-activity-thread-action-bindings'
import { ActivityThreadListPane } from '../thread-list/activity-thread-list-pane'
import { useAgentPaneThreads } from '../threads/use-agent-pane-threads'
import { ActivityThreadOptionsMenu } from '../thread-list/activity-thread-options-menu'
import { AgentTerminalDialog } from '../../dashboard/terminal-preview/AgentTerminalDialog'
import type {
  ActivityGroupBy,
  ThreadReadFilter
} from '../../../../../shared/agent-status/presentation/agents-view-thread-filters'
import {
  selectDetectedWorktreesByRepo,
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { ActivityPopoutContent } from '../../sidebar/activity-popout'
import { useActivityPopoutReply } from '../../sidebar/use-activity-popout-reply'

/** Select threads by revealing their existing panes; threads whose panes are gone remain listed but inert. */
export type SidebarAgentsListProps = {
  readFilter: ThreadReadFilter
  setReadFilter: (filter: ThreadReadFilter) => void
  groupBy: ActivityGroupBy
  setGroupBy: (groupBy: ActivityGroupBy) => void
  query: string
  setQuery: (query: string) => void
  optionsTarget?: HTMLElement | null
  scrollTopRef?: React.MutableRefObject<number>
  sidebarTarget?: HTMLElement | null
  active?: boolean
  badgeTarget?: HTMLElement | null
  popoutOpen?: boolean
}

export default function SidebarAgentsList({
  readFilter,
  setReadFilter,
  groupBy,
  setGroupBy,
  query,
  setQuery,
  optionsTarget,
  scrollTopRef,
  active = true,
  sidebarTarget,
  badgeTarget,
  popoutOpen
}: SidebarAgentsListProps): React.JSX.Element {
  const t = useTranslate()
  // Subscribe here because the translated search row mounts conditionally.
  useTranslation()
  const compactMode = useAppStore((s) => s.agentsCompactMode)
  const setCompactMode = useAppStore((s) => s.setAgentsCompactMode)
  const showSearch = useAppStore((s) => s.agentsShowSearch)
  const setShowSearch = useAppStore((s) => s.setAgentsShowSearch)
  const showChildAgents = useAppStore((s) => s.agentsShowChildAgents)
  const setShowChildAgents = useAppStore((s) => s.setAgentsShowChildAgents)
  const selectedPaneKey = useAppStore((s) =>
    (active || popoutOpen) && s.activeWorktreeId
      ? getFocusedAgentPaneKeyForWorktree(s, s.activeWorktreeId)
      : null
  )
  const sidebarInputRef = useRef<HTMLInputElement | null>(null)
  const popoutInputRef = useRef<HTMLInputElement | null>(null)
  const popoutViewRef = useRef<HTMLDivElement | null>(null)
  const popoutScrollTopRef = useRef(0)

  const handleShowSearchChange = useCallback(
    (visible: boolean, inputRef: React.RefObject<HTMLInputElement | null>) => {
      setShowSearch(visible)
      if (!visible) {
        setQuery('')
        return
      }
      // Focus after the newly visible input mounts.
      requestAnimationFrame(() => inputRef.current?.focus())
    },
    [setQuery, setShowSearch]
  )

  const {
    storeData,
    effectiveSelectedPaneKey,
    visibleThreads,
    markAllReadThreads,
    visibleThreadGroups
  } = useAgentPaneThreads({
    query,
    readFilter,
    groupBy,
    selectedPaneKey,
    showChildAgents,
    badgeOnly: !active && !popoutOpen
  })

  const {
    markThreadRead,
    markThreadUnread,
    markThreadsRead,
    markThreadsUnread,
    selectThread,
    jumpToWorkspace,
    markAllThreadsRead,
    hasUnreadThreads,
    hasCompletedThreads,
    handleClearCompleted
  } = useActivityThreadActionBindings({
    visibleThreads,
    markAllReadThreads,
    acknowledgeAgents: storeData.acknowledgeAgents,
    unacknowledgeAgents: storeData.unacknowledgeAgents
  })
  const popoutReply = useActivityPopoutReply(
    popoutOpen === true,
    selectThread,
    showSearch ? popoutInputRef : popoutViewRef
  )

  const worktreesByRepo = selectWorktreesByRepo(storeData)
  const detectedWorktreesByRepo = selectDetectedWorktreesByRepo(storeData)
  const folderWorkspaces = selectFolderWorkspaces(storeData)

  const canJumpToWorkspace = useCallback(
    (thread: Parameters<typeof hasActivityThreadWorkspace>[0]) =>
      hasActivityThreadWorkspace(thread, {
        worktreesByRepo,
        detectedWorktreesByRepo,
        folderWorkspaces,
        floatingWorkspacePath: storeData.floatingWorkspacePath,
        defaultHostId: storeData.defaultHostId
      }),
    [
      worktreesByRepo,
      detectedWorktreesByRepo,
      folderWorkspaces,
      storeData.floatingWorkspacePath,
      storeData.defaultHostId
    ]
  )

  const counts = { attention: 0, working: 0 }
  for (const thread of visibleThreads) {
    if (!thread.currentAgentState) {
      continue
    }
    const status = activityThreadStatusId(thread)
    if (status === 'waiting' || status === 'blocked') {
      counts.attention += 1
    } else if (status === 'working' || status === 'monitoring') {
      counts.working += 1
    }
  }

  const badge = badgeTarget
    ? createPortal(<SidebarActivityBadge counts={counts} />, badgeTarget)
    : null
  const renderView = (
    activityFilterInputRef: React.RefObject<HTMLInputElement | null>,
    viewScrollTopRef: React.MutableRefObject<number> | undefined,
    isPopout: boolean
  ): React.JSX.Element => {
    const options = (
      <ActivityThreadOptionsMenu
        groupBy={groupBy}
        onGroupByChange={setGroupBy}
        compactMode={compactMode}
        showChildAgents={showChildAgents}
        hasUnreadThreads={hasUnreadThreads}
        hasCompletedThreads={hasCompletedThreads}
        onCompactModeChange={setCompactMode}
        onShowChildAgentsChange={setShowChildAgents}
        onMarkAllThreadsRead={markAllThreadsRead}
        onClearCompleted={handleClearCompleted}
        showSearch={showSearch}
        onShowSearchChange={(visible) => handleShowSearchChange(visible, activityFilterInputRef)}
        unreadOnly={readFilter === 'unread'}
        onUnreadOnlyChange={(unreadOnly) => setReadFilter(unreadOnly ? 'unread' : 'all')}
      />
    )
    return (
      <div
        ref={isPopout ? popoutViewRef : undefined}
        tabIndex={isPopout ? -1 : undefined}
        className="flex min-h-0 flex-1 flex-col outline-none"
      >
        {showSearch || isPopout ? (
          <div className="flex shrink-0 items-center justify-end gap-1 border-b border-border px-2 py-1.5">
            {showSearch ? (
              <Input
                ref={activityFilterInputRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && !isPopout) {
                    handleShowSearchChange(false, activityFilterInputRef)
                  }
                }}
                placeholder={t(
                  'auto.components.activity.ActivityPrototypePage.795cbf26e2',
                  'Filter...'
                )}
                className="h-7 w-full text-[11px] shadow-none focus-visible:ring-0"
                aria-label={t('auto.components.activity.ActivityPrototypePage.search', 'Search')}
              />
            ) : null}
            {isPopout ? options : null}
          </div>
        ) : null}
        <ActivityThreadListPane
          activityFilterInputRef={activityFilterInputRef}
          query={query}
          onQueryChange={setQuery}
          groupBy={groupBy}
          onGroupByChange={setGroupBy}
          readFilter={readFilter}
          onReadFilterChange={setReadFilter}
          compactMode={compactMode}
          showChildAgents={showChildAgents}
          hasUnreadThreads={hasUnreadThreads}
          onCompactModeChange={setCompactMode}
          onShowChildAgentsChange={setShowChildAgents}
          onMarkAllThreadsRead={markAllThreadsRead}
          hasCompletedThreads={hasCompletedThreads}
          onClearCompleted={handleClearCompleted}
          visibleThreadGroups={visibleThreadGroups}
          visibleThreadCount={visibleThreads.length}
          selectedPaneKey={effectiveSelectedPaneKey}
          onSelectThread={isPopout ? popoutReply.selectPopoutThread : selectThread}
          onJumpToWorkspace={jumpToWorkspace}
          onMarkThreadRead={markThreadRead}
          onMarkThreadUnread={markThreadUnread}
          onMarkThreadsRead={markThreadsRead}
          onMarkThreadsUnread={markThreadsUnread}
          canJumpToWorkspace={canJumpToWorkspace}
          allowMarkUnreadWhenSelected
          showJumpAction={false}
          showFilterControls={false}
          showOptionsMenu={false}
          showInlineActions={false}
          scrollTopRef={viewScrollTopRef}
          quoteMessages
          onQuickReply={isPopout ? popoutReply.openReply : undefined}
          previewSuppressed={isPopout && popoutReply.card !== null}
        />
        {!isPopout && optionsTarget ? createPortal(options, optionsTarget) : null}
      </div>
    )
  }

  const sidebarView =
    active && sidebarTarget ? renderView(sidebarInputRef, scrollTopRef, false) : null
  return (
    <>
      {badge}
      {sidebarTarget && sidebarView ? createPortal(sidebarView, sidebarTarget) : sidebarView}
      {popoutOpen ? (
        <ActivityPopoutContent
          navigatingRef={popoutReply.navigatingRef}
          replyTriggerRef={popoutReply.replyTriggerRef}
        >
          {renderView(popoutInputRef, popoutScrollTopRef, true)}
        </ActivityPopoutContent>
      ) : null}
      {popoutReply.card ? (
        <AgentTerminalDialog
          card={popoutReply.card}
          onOpenChange={popoutReply.closeReply}
          onReveal={popoutReply.revealReply}
          onCloseAutoFocus={popoutReply.restoreReplyFocus}
        />
      ) : null}
    </>
  )
}
