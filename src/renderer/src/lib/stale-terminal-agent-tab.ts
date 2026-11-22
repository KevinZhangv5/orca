import { useAppStore } from '@/store'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { toRuntimeWorktreeSelector } from '@/runtime/rpc/targets/runtime-worktree-selector'
import type { RuntimeTerminalListResult } from '../../../shared/terminal/runtime/runtime-terminal-contracts'
import type { AppState } from '@/store/types'
import { closeTerminalTab } from '@/components/terminal/tab-lifecycle/terminal-tab-actions'
import { resolveTerminalCloseTarget } from '@/components/terminal/tab-lifecycle/terminal-close-target'
import { parseExecutionHostId } from '../../../shared/execution-host/execution-host'
import { parsePaneKey } from '../../../shared/workspace-layout/stable-pane-id'
import type { Tab } from '../../../shared/workspace-layout/tab-groups/tab-types'
import { getPtyExecutionHost } from '../../../shared/terminal/pty/lifecycle/terminal-execution-host'
import { agentProviderSessionsEqual } from '../../../shared/agent-session/lifecycle/resume/agent-provider-session-equality'
import { getAgentResumeArgv } from '../../../shared/agent-launch/startup/agent-resume-argv'
import { agentTurnEndedUncleanly } from '../../../shared/agent-status/lifecycle/agent-main-agent-verdict'
import { isHibernationDoneRecord } from '../../../shared/agent-session/lifecycle/resume/hibernation-done-record'
import { sharedPromiseSettlementWaiters } from '../../../shared/concurrency/promise-settlement-waiters'
import { getKnownExecutionHostIdForWorktree } from './workspace/ownership/worktree-runtime-owner'
import { resolveWorktreeOperationRouteForHost } from './workspace/ownership/worktree-operation-route'
import {
  getForegroundTerminalTabIds,
  getForegroundTerminalTabLastSeenAtById
} from '../components/terminal-pane/parking/retention/foreground-terminal-tabs'
import { getAgentHibernationPaneOutputEpoch } from './agent-session/hibernation/agent-hibernation-output-activity'
import { mergePendingTerminalInputActivity } from './terminal/input/terminal-input-activity-coalescing'
import { isPtyLocked } from './pane-manager/mobile-driver-state'
import { lastInputBlocksHibernation } from './agent-session/hibernation/agent-hibernation-input-guard'
import { getEntryTabId } from './agent-session/hibernation/agent-hibernation-pane-eligibility'
import { confirmAndHibernateExactCompletedPane } from './agent-session/hibernation/agent-hibernation-coordinator'
import type { AgentHibernationConfirmationState } from './agent-session/hibernation/agent-hibernation-confirmation'
import {
  agentCompletionActivityAt,
  canCloseStaleAgentTabs,
  readStaleAgentTabCloseDays,
  findStaleAgentTabSurface,
  hasStaleAgentTabDraft,
  isStaleAgentTab
} from './stale-agent-tab-policy'

function getTerminalOwner(state: AppState, tab: Tab) {
  const knownHost = getKnownExecutionHostIdForWorktree(state, tab.worktreeId)
  const host = parseExecutionHostId(tab.executionHostId ?? knownHost)
  const route = host && resolveWorktreeOperationRouteForHost(state, tab.worktreeId, host.id)
  // Paired mirrors cannot compare-and-close a sleeping tab on its owner; user closes may replay later.
  return host &&
    host.id === knownHost &&
    host.kind !== 'runtime' &&
    route &&
    !route.runtimeEnvironmentId
    ? host
    : null
}

function readTerminalCandidate(original: Tab, days: number) {
  const state = useAppStore.getState()
  if (!canCloseStaleAgentTabs(state, days)) {
    return null
  }
  const tab = findStaleAgentTabSurface(state, original)
  if (!tab) {
    return null
  }

  const { worktreeId, entityId: tabId } = tab
  const row = state.tabsByWorktree[worktreeId]?.find((item) => item.id === tabId)
  const closeTarget = resolveTerminalCloseTarget(state, tab.id, undefined)
  const layout = state.terminalLayoutsByTabId[tabId]
  const root = layout?.root
  if (
    !row ||
    closeTarget?.worktreeId !== worktreeId ||
    closeTarget.terminalTabId !== tabId ||
    row.isPinned ||
    row.pendingActivationSpawn ||
    (row.recovery && row.recovery.outcome !== 'success') ||
    root?.type !== 'leaf' ||
    state.automaticAgentResumeClaimsByTabId[tabId] ||
    state.pendingStartupByTabId[tabId] ||
    state.pendingReconnectTabByWorktree[worktreeId]?.includes(tabId) ||
    state.pendingReconnectPtyIdByTabId[tabId] ||
    (state.lastKnownRelayPtyIdByTabId[tabId] && !row.ptyId) ||
    state.deferredSshSessionIdsByTabId[tabId] ||
    state.unverifiedPtyLossTabIds[tabId] ||
    getForegroundTerminalTabIds().includes(tabId)
  ) {
    return null
  }
  const paneKey = `${tabId}:${root.leafId}`
  const entry = state.agentStatusByPaneKey.get(paneKey)
  const record = state.sleepingAgentSessionsByPaneKey[paneKey]
  if (!entry && !record) {
    return null
  }
  const owner = getTerminalOwner(state, tab)
  const ssh = owner?.kind === 'ssh' ? state.sshConnectionStates.get(owner.targetId) : undefined
  const pane = parsePaneKey(paneKey)
  const start = state.terminalPaneStartsByPaneKey[paneKey]
  if (
    !owner ||
    (owner.kind === 'ssh' && ssh?.status !== 'connected') ||
    !pane ||
    (start && start.status !== 'sleeping') ||
    state.terminalPaneResumeOutcomesByPaneKey[paneKey]?.outcome === 'resume-unavailable' ||
    hasStaleAgentTabDraft(state, tab, paneKey)
  ) {
    return null
  }
  const leafPtyId = layout.ptyIdsByLeafId?.[pane.leafId]
  if (Object.keys(layout.ptyIdsByLeafId ?? {}).some((leaf) => leaf !== pane.leafId)) {
    return null
  }
  const livePtys = new Set(state.ptyIdsByTabId[tabId] ?? [])
  const ptyId = row.ptyId
  if (
    (ptyId
      ? livePtys.size !== 1 || !livePtys.has(ptyId) || leafPtyId !== ptyId
      : livePtys.size > 0) ||
    (leafPtyId && (getPtyExecutionHost(leafPtyId) ?? 'local') !== owner.id) ||
    (leafPtyId && isPtyLocked(leafPtyId)) ||
    (ptyId && state.pendingPaneAccountRestarts[ptyId])
  ) {
    return null
  }
  const inputAt = mergePendingTerminalInputActivity(state.lastTerminalInputAtByPaneKey)[paneKey]
  const foregroundAt = getForegroundTerminalTabLastSeenAtById()[tabId]

  if (
    entry &&
    (!agentCompletionActivityAt(entry) ||
      entry.paneKey !== paneKey ||
      getEntryTabId(entry) !== tabId ||
      (entry.worktreeId && entry.worktreeId !== worktreeId) ||
      (entry.connectionId && (owner.kind !== 'ssh' || entry.connectionId !== owner.targetId)) ||
      entry.subagents?.length ||
      agentTurnEndedUncleanly(entry) ||
      (inputAt !== undefined && lastInputBlocksHibernation(entry, inputAt)))
  ) {
    return null
  }

  if (ptyId) {
    if (
      !entry?.agentType ||
      !entry.providerSession ||
      entry.terminalResumeEligible === false ||
      !isStaleAgentTab(
        tab,
        Date.now(),
        days,
        agentCompletionActivityAt(entry),
        foregroundAt,
        inputAt
      )
    ) {
      return null
    }
    return {
      tab,
      owner,
      ssh,
      paneKey,
      ptyId,
      leafPtyId,
      agent: entry.agentType,
      providerSession: entry.providerSession,
      generation: row.generation,
      outputEpoch: getAgentHibernationPaneOutputEpoch(paneKey)
    }
  }
  if (
    !record ||
    (record.tabId && record.tabId !== tabId) ||
    record.paneKey !== paneKey ||
    record.worktreeId !== worktreeId ||
    !isHibernationDoneRecord(record) ||
    agentTurnEndedUncleanly(record) ||
    !getAgentResumeArgv(record.agent, record.providerSession) ||
    (owner.kind === 'ssh' && record.connectionId !== owner.targetId) ||
    (owner.kind === 'local' && record.connectionId) ||
    (entry &&
      (!entry.providerSession ||
        entry.agentType !== record.agent ||
        !agentProviderSessionsEqual(
          record.agent,
          entry.providerSession,
          record.providerSession
        ))) ||
    !isStaleAgentTab(
      tab,
      Date.now(),
      days,
      record.updatedAt,
      agentCompletionActivityAt(entry),
      foregroundAt,
      inputAt
    )
  ) {
    return null
  }
  return {
    tab,
    owner,
    ssh,
    paneKey,
    ptyId,
    leafPtyId,
    record,
    agent: record.agent,
    providerSession: record.providerSession,
    generation: row.generation,
    outputEpoch: getAgentHibernationPaneOutputEpoch(paneKey)
  }
}

type TerminalCandidate = NonNullable<ReturnType<typeof readTerminalCandidate>>

function sameSession(a: TerminalCandidate, b: TerminalCandidate): boolean {
  return (
    a.paneKey === b.paneKey &&
    a.owner.id === b.owner.id &&
    a.ssh === b.ssh &&
    a.generation === b.generation &&
    a.outputEpoch === b.outputEpoch &&
    a.agent === b.agent &&
    agentProviderSessionsEqual(a.agent, a.providerSession, b.providerSession)
  )
}

async function verifyTerminalLiveness(
  candidate: TerminalCandidate,
  signal: AbortSignal
): Promise<boolean> {
  const { owner, tab, paneKey, leafPtyId, ptyId } = candidate
  const result = await sharedPromiseSettlementWaiters(
    callRuntimeRpc<RuntimeTerminalListResult>(
      { kind: 'local' },
      'terminal.list',
      {
        worktree: toRuntimeWorktreeSelector(tab.worktreeId),
        limit: 10_000,
        requireFreshPtyLiveness: true,
        includeVisualLayouts: false
      },
      { signal }
    )
  ).wait({ signal, timeoutMs: 5_000 })
  if (result.truncated || result.hostScope?.hostIds.includes(owner.id) !== true) {
    return false
  }
  const matching = result.terminals.filter(
    (terminal) =>
      terminal.tabId === tab.entityId ||
      terminal.recordedPaneKey === paneKey ||
      (leafPtyId && terminal.ptyId === leafPtyId) ||
      (!ptyId && !leafPtyId && terminal.orphaned && !terminal.recordedPaneKey)
  )
  return ptyId
    ? matching.length === 1 &&
        matching[0]?.ptyId === ptyId &&
        matching[0].connected &&
        matching[0].verdict !== 'unverifiable'
    : matching.length === 0
}

export async function closeStaleTerminalAgentTab(
  tab: Tab,
  previous: AgentHibernationConfirmationState,
  signal: AbortSignal,
  days = readStaleAgentTabCloseDays(useAppStore.getState())
): Promise<AgentHibernationConfirmationState> {
  const initial = readTerminalCandidate(tab, days)
  if (!initial || signal.aborted) {
    return {}
  }
  const current = (): TerminalCandidate | null => {
    if (signal.aborted) {
      return null
    }
    const candidate = readTerminalCandidate(tab, days)
    return candidate && sameSession(initial, candidate) ? candidate : null
  }
  let confirmationState: AgentHibernationConfirmationState = {}
  if (initial.ptyId) {
    confirmationState = await confirmAndHibernateExactCompletedPane({
      worktreeId: tab.worktreeId,
      paneKey: initial.paneKey,
      previous,
      stillEligible: () => current()?.ptyId === initial.ptyId,
      verifyOwner: () => verifyTerminalLiveness(initial, signal)
    })
  }
  const slept = current()
  if (!slept?.record || slept.ptyId || !(await verifyTerminalLiveness(slept, signal))) {
    return confirmationState
  }
  const final = current()
  if (!final?.ptyId && final?.record === slept.record && final.leafPtyId === slept.leafPtyId) {
    // The exact owner has certified that the layout's leftover PTY hint is no longer live.
    closeTerminalTab(tab.id, {
      reason: 'cleanup',
      rejectPinned: true,
      localPtyTeardownOwnedExternally: true
    })
  }
  return confirmationState
}
