import type { AppState } from '@/store/types'
import { resolveStaleAgentTabCloseDays } from '../../../shared/stale-agent-tab-close-days'
import type { Tab } from '../../../shared/workspace-layout/tab-groups/tab-types'
import type { AgentStatusEntry } from '../../../shared/agent-status/contracts/agent-status-types'
import { agentChildWorkLiveness } from '../../../shared/agent-status/child-work/agent-status-child-work-liveness'
import { agentStatusAuthorityObservedAt } from '../../../shared/agent-status/contracts/agent-status-freshness'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../shared/workspace/identity/floating-workspace-id'
import { nativeChatComposerHasUserContent } from '@/components/native-chat/attachments/chips/native-chat-pending-attachment-cache'
import { readNativeChatComposerDraft } from '@/components/native-chat/drafts/native-chat-composer-draft-store'
import { hasLoadedNativeChatComposerDrafts } from '@/components/native-chat/drafts/native-chat-composer-draft-load'
import { findTabAndWorktree } from '@/store/slices/tabs/tab-group-state'

export const DAY_MS = 24 * 60 * 60 * 1000

export function readStaleAgentTabCloseDays(state: AppState): number {
  return state.settings ? resolveStaleAgentTabCloseDays(state.settings.staleAgentTabCloseDays) : 0
}

export function canCloseStaleAgentTabs(state: AppState, days: number): boolean {
  return days > 0 && days === readStaleAgentTabCloseDays(state)
}

export function isStaleAgentTab(
  tab: Tab,
  now: number,
  days: number,
  activityAt: number | undefined,
  ...otherInteractions: (number | undefined)[]
): boolean {
  // A tab clock alone cannot prove when its agent finished.
  if (days <= 0 || !isValidTimestamp(activityAt)) {
    return false
  }
  return (
    now -
      Math.max(
        activityAt,
        ...[tab.createdAt, tab.lastFocusedAt, ...otherInteractions].filter(isValidTimestamp)
      ) >=
    days * DAY_MS
  )
}

function isValidTimestamp(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

export function agentCompletionActivityAt(entry: AgentStatusEntry | undefined): number | undefined {
  if (
    entry?.state !== 'done' ||
    entry.restoredUnconfirmed ||
    entry.interactivePrompt ||
    agentChildWorkLiveness(entry.children) ||
    (entry.orchestration &&
      !['completed', 'failed', 'circuit_broken'].includes(entry.orchestration.dispatchStatus ?? ''))
  ) {
    return undefined
  }
  const clocks = [
    entry.turnEndedAt,
    agentStatusAuthorityObservedAt(entry),
    entry.stateStartedAt
  ].filter(isValidTimestamp)
  return clocks.length ? Math.max(...clocks) : undefined
}

export function findStaleAgentTabSurface(state: AppState, original: Tab): Tab | undefined {
  const found = findTabAndWorktree(state.unifiedTabsByWorktree, original.id)
  const tab = found?.tab
  if (
    !tab ||
    found.worktreeId !== original.worktreeId ||
    tab.worktreeId !== original.worktreeId ||
    tab.worktreeId === FLOATING_TERMINAL_WORKTREE_ID ||
    tab.contentType !== original.contentType ||
    tab.entityId !== original.entityId ||
    tab.createdAt !== original.createdAt ||
    tab.executionHostId !== original.executionHostId ||
    tab.isPinned
  ) {
    return undefined
  }
  // In a split workspace all selected group tabs can be visible, even without keyboard focus.
  if (
    state.activeWorktreeId === tab.worktreeId &&
    ((tab.contentType === 'terminal' &&
      state.activeTabType === 'terminal' &&
      state.activeTabId === tab.entityId) ||
      state.groupsByWorktree[tab.worktreeId]?.some((group) => group.activeTabId === tab.id))
  ) {
    return undefined
  }
  return tab
}

export function hasStaleAgentTabDraft(state: AppState, tab: Tab, scope: string): boolean {
  const launchDraft = state.nativeChatLaunchDraftByTabId[tab.entityId]
  return (
    !hasLoadedNativeChatComposerDrafts() ||
    nativeChatComposerHasUserContent(scope) ||
    readNativeChatComposerDraft(scope).text !== '' ||
    state.nativeChatLaunchPromptByTabId[tab.entityId] !== undefined ||
    Boolean(launchDraft?.text && !launchDraft.adopted && !launchDraft.resolved)
  )
}
