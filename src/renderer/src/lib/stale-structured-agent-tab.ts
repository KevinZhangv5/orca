import { useAppStore } from '@/store'
import type { Tab } from '../../../shared/workspace-layout/tab-groups/tab-types'
import { structuredAgentSessionPaneKey } from '../../../shared/agent-session/view/structured-agent-session-projection'
import { structuredAgentSessionDraftScopeKey } from '@/components/native-chat/drafts/native-chat-draft-scope'
import { admitStructuredAgentSession } from '@/lib/agent-session/structured-agent-session-busy'
import {
  structuredAgentSessionOwnerForTab,
  structuredAgentSessionTargetForHost
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { getStructuredAgentSessionLaunchLifecycle } from '@/lib/agent-session/launch/structured-agent-session-launch-registry'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { getRuntimeEnvironmentRevision } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import { toRuntimeWorktreeSelector } from '@/runtime/rpc/targets/runtime-worktree-selector'
import type { RuntimeMobileSessionTabsResult } from '../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { agentStatusAuthorityObservedAt } from '../../../shared/agent-status/contracts/agent-status-freshness'
import {
  agentCompletionActivityAt,
  canCloseStaleAgentTabs,
  readStaleAgentTabCloseDays,
  findStaleAgentTabSurface,
  hasStaleAgentTabDraft,
  isStaleAgentTab
} from './stale-agent-tab-policy'

export async function closeStaleStructuredAgentTab(
  tab: Tab,
  signal: AbortSignal,
  days = readStaleAgentTabCloseDays(useAppStore.getState())
): Promise<void> {
  const { worktreeId, entityId } = tab
  // Admission fences the exact stamped owner. Legacy unqualified tabs may be restored later.
  const target = structuredAgentSessionTargetForHost(tab.executionHostId)
  if (!tab.executionHostId || !target) {
    return
  }
  const getRuntime = () =>
    target.kind === 'environment'
      ? useAppStore.getState().runtimeStatusByEnvironmentId.get(target.environmentId)
      : undefined
  const getPairingRevision = () =>
    target.kind === 'environment' ? getRuntimeEnvironmentRevision(target.environmentId) : undefined
  const runtime = getRuntime()
  const expectedEnvironmentRuntimeId = runtime?.status?.runtimeId
  const expectedEnvironmentPairingRevision = getPairingRevision()

  const paneKey = structuredAgentSessionPaneKey(tab.id, entityId)
  const scope = structuredAgentSessionDraftScopeKey(entityId)
  const stillEligible = (): boolean => {
    const state = useAppStore.getState()
    const freshTab = findStaleAgentTabSurface(state, tab)
    const entry = state.agentStatusByPaneKey.get(paneKey)
    const launch = getStructuredAgentSessionLaunchLifecycle(worktreeId, entityId)
    const freshRuntime = getRuntime()
    return Boolean(
      !signal.aborted &&
      canCloseStaleAgentTabs(state, days) &&
      freshRuntime?.status?.runtimeId === expectedEnvironmentRuntimeId &&
      freshRuntime?.connectionGeneration === runtime?.connectionGeneration &&
      freshRuntime?.hostContactEpoch === runtime?.hostContactEpoch &&
      getPairingRevision() === expectedEnvironmentPairingRevision &&
      freshTab &&
      structuredAgentSessionOwnerForTab(state, freshTab) === tab.executionHostId &&
      entry?.paneKey === paneKey &&
      (!entry.worktreeId || entry.worktreeId === worktreeId) &&
      !entry.subagents?.length &&
      // Admission treats failed launches without a feed as idle for manual close.
      (launch === null || launch === 'published') &&
      !hasStaleAgentTabDraft(state, freshTab, scope) &&
      isStaleAgentTab(freshTab, Date.now(), days, agentCompletionActivityAt(entry))
    )
  }
  if (!stillEligible()) {
    return
  }
  if (target.kind === 'environment') {
    if (!expectedEnvironmentRuntimeId || expectedEnvironmentPairingRevision === undefined) {
      return
    }
    const result = await callRuntimeRpc<RuntimeMobileSessionTabsResult>(
      target,
      'session.tabs.list',
      { worktree: toRuntimeWorktreeSelector(worktreeId) },
      { signal, timeoutMs: 5_000, expectedEnvironmentRuntimeId, expectedEnvironmentPairingRevision }
    )
    const hostTabs = result.tabs.filter(
      (item) => item.type === 'agent-session' && item.sessionId === entityId
    )
    const [hostTab] = hostTabs
    if (
      !stillEligible() ||
      result.agentSessionsUnverifiable ||
      hostTabs.length !== 1 ||
      hostTab?.type !== 'agent-session' ||
      hostTab.isPinned ||
      hostTab.isActive ||
      hostTab.chatStatus?.state !== 'done' ||
      !isStaleAgentTab(tab, Date.now(), days, agentStatusAuthorityObservedAt(hostTab.chatStatus))
    ) {
      return
    }
  }
  await admitStructuredAgentSession(worktreeId, tab, 'stale-agent-tab-close', (busy, attempt) => {
    if (!busy && attempt.current() && stillEligible()) {
      useAppStore.getState().closeUnifiedTab(tab.id)
    }
  })
}
