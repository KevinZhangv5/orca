import React, { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { useAppStore } from '@/store'
import { translate } from '@/i18n/i18n'
import { hasActivityThreadWorkspace } from '@/components/activity/activity-thread-actions'
import { useActivityThreadActionBindings } from '@/components/activity/use-activity-thread-action-bindings'
import { ActivityThreadListPane } from '@/components/activity/activity-thread-list-pane'
import { useAgentPaneThreads } from '@/components/activity/use-agent-pane-threads'
import { ActivityThreadOptionsMenu } from '@/components/activity/activity-thread-controls'
import { AgentTerminalDialog } from '@/components/dashboard-popout/AgentTerminalDialog'
import type { ActivityGroupBy, ThreadReadFilter } from '@/components/activity/activity-thread-types'
import {
  selectDetectedWorktreesByRepo,
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspace-record-selectors'
import { ActivityPopoutContent } from './activity-popout'
import { useActivityPopoutReply } from './use-activity-popout-reply'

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
  sidebarTarget,
  popoutOpen
}: SidebarAgentsListProps): React.JSX.Element {
  // Subscribe here because the translated search row mounts conditionally.
  useTranslation()
  const compactMode = useAppStore((s) => s.agentsCompactMode)
  const setCompactMode = useAppStore((s) => s.setAgentsCompactMode)
  const showSearch = useAppStore((s) => s.agentsShowSearch)
  const setShowSearch = useAppStore((s) => s.setAgentsShowSearch)
  const showChildAgents = useAppStore((s) => s.agentsShowChildAgents)
  const setShowChildAgents = useAppStore((s) => s.setAgentsShowChildAgents)
  const [selectedPaneKey, setSelectedPaneKey] = useState<string | null>(null)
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
    selectedPaneKeyIsLive,
    effectiveSelectedPaneKey,
    visibleThreads,
    markAllReadThreads,
    visibleThreadGroups
  } = useAgentPaneThreads({ query, readFilter, groupBy, selectedPaneKey, showChildAgents })

  useEffect(() => {
    if (!selectedPaneKeyIsLive) {
      setSelectedPaneKey(null)
    }
  }, [selectedPaneKeyIsLive])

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
    unacknowledgeAgents: storeData.unacknowledgeAgents,
    setSelectedPaneKey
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
                placeholder={translate(
                  'auto.components.activity.ActivityPrototypePage.795cbf26e2',
                  'Filter...'
                )}
                className="h-7 w-full text-[11px] shadow-none focus-visible:ring-0"
                aria-label={translate(
                  'auto.components.activity.ActivityPrototypePage.search',
                  'Search'
                )}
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
    sidebarTarget === null ? null : renderView(sidebarInputRef, scrollTopRef, false)
  return (
    <>
      {sidebarTarget && sidebarView ? createPortal(sidebarView, sidebarTarget) : sidebarView}
      {popoutOpen !== undefined ? (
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
