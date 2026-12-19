import { useSyncExternalStore } from 'react'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import type { RuntimeStatuses } from '@/store/slices/runtime-status/views/runtime-status-owner'
import { getKnownExecutionHostIdForWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner'
import {
  adoptAgentSessionLaunchVerdict,
  structuredAgentSessionLaunchFeasible
} from '@/lib/agent-session/launch/routing/agent-session-launch-plan'
import { hostCapabilitiesFrom } from '@/lib/agent-session/launch/routing/agent-launch-route-input'
import { beginStructuredAgentSessionProvisionalLaunch } from '@/lib/agent-session/structured-agent-session-provisional-tab'
import {
  findLastTabWithId,
  resolvePaneLastAgentConversation
} from '../../../lib/agent-session/identity/pane-agent-conversations'
import {
  LOCAL_EXECUTION_HOST_ID,
  parseExecutionHostId,
  parseRoutableExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import {
  adoptsCliConversations,
  CLI_CONVERSATION_ADOPTING_AGENTS,
  type CliConversationRowAgent
} from '../../../../../shared/agent-session/view/structured-agent-cli-conversation-adoption'
import { workspaceKindForWorktreeId } from '../../../../../shared/agent-launch/contracts/workspace-launch-kind'
import { isPersonWorkspaceKey } from '../../../../../shared/workspace/identity/person-workspace-key'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { closeMountedTerminalLeaf } from '../../terminal-pane/layout/close/mounted-terminal-leaf-close-registry'
import { closeTerminalTab } from '../../terminal/tab-lifecycle/terminal-tab-actions'
import { isWebRuntimeSessionActive } from '@/runtime/web-session-tabs-sync/identity/web-runtime-session-environment'
import { adoptingAgentOnHost } from '../../right-sidebar/ai-vault/session-actions/ai-vault-session-resume-in-chat-launch'
import { resolveCliChatResumeSource } from './cli-chat-resume-source'

export type EmptyCliToChatTarget = {
  tabId: string
  workspaceId: string
  paneKey: string
  agent: CliConversationRowAgent
  executionHostId: ExecutionHostId
}

const pendingKeys = new Set<string>()
const listeners = new Set<() => void>()

const pendingKeyFor = (target: EmptyCliToChatTarget): string =>
  `${target.executionHostId}\0${target.paneKey}`

const notifyPendingChanged = (): void => {
  listeners.forEach((listener) => listener())
}

const subscribePending = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function leafIdFromPaneKey(tabId: string, paneKey: string): string | null {
  const prefix = `${tabId}:`
  if (!paneKey.startsWith(prefix)) {
    return null
  }
  const leafId = paneKey.slice(prefix.length)
  return leafId.length > 0 ? leafId : null
}

function canHostSwitchEmptyCliToChat(
  executionHostId: ExecutionHostId,
  statuses: RuntimeStatuses
): boolean {
  if (executionHostId === LOCAL_EXECUTION_HOST_ID) {
    return true
  }
  if (parseRoutableExecutionHostId(executionHostId)?.kind !== 'runtime') {
    return false
  }
  return hostCapabilitiesFrom(statuses, executionHostId) !== null
}

function resolveRunningEmptyAgent(
  state: AppState,
  tabId: string,
  worktreeId: string,
  paneKey: string,
  leafId: string
): CliConversationRowAgent | null {
  const tab = findLastTabWithId(state.tabsByWorktree, worktreeId, tabId)
  if (!tab) {
    return null
  }
  const liveStatus = state.agentStatusByPaneKey.get(paneKey)
  if (
    liveStatus?.paneSleep ||
    liveStatus?.launchAttested === false ||
    liveStatus?.executionHost === 'shared' ||
    liveStatus?.terminalResumeEligible === false ||
    liveStatus?.providerSession?.id
  ) {
    return null
  }
  if (liveStatus?.agentType) {
    return adoptsCliConversations(liveStatus.agentType) ? liveStatus.agentType : null
  }
  if (
    state.recentlyRetiredAgentStatusPaneKeys?.[paneKey] ||
    state.recentlyClosedAgentStatusTabIds?.[tabId] ||
    state.sleepingAgentSessionsByPaneKey?.[paneKey]
  ) {
    return null
  }
  if (!tab.launchAgent || !adoptsCliConversations(tab.launchAgent)) {
    return null
  }
  if (tab.agentLaunchPane) {
    if (
      tab.agentLaunchPane.leafId !== leafId ||
      tab.agentLaunchPane.outcome?.kind === 'not-started' ||
      tab.agentLaunchPane.outcome?.kind === 'unconfirmed'
    ) {
      return null
    }
    return tab.launchAgent
  }
  const layout = state.terminalLayoutsByTabId[tabId]
  if (layout?.root && (layout.root.type !== 'leaf' || layout.root.leafId !== leafId)) {
    return null
  }
  return tab.launchAgent
}

/** Empty-state fallback for "Continue in chat" before a CLI agent reports a providerSession.id. */
export function resolveEmptyCliToChatTarget(
  state: AppState,
  statuses: RuntimeStatuses,
  args: { tab: { id: string; worktreeId: string }; paneKey: string }
): EmptyCliToChatTarget | null {
  if (isPersonWorkspaceKey(args.tab.worktreeId)) {
    return null
  }
  const leafId = leafIdFromPaneKey(args.tab.id, args.paneKey)
  if (!leafId) {
    return null
  }
  // Defer to upstream resume whenever the pane already owns a provider conversation.
  if (
    resolveCliChatResumeSource(state, statuses, args) !== null ||
    resolvePaneLastAgentConversation(
      state,
      { worktreeId: args.tab.worktreeId, paneKey: args.paneKey },
      adoptsCliConversations
    ) !== null
  ) {
    return null
  }
  const agent = resolveRunningEmptyAgent(
    state,
    args.tab.id,
    args.tab.worktreeId,
    args.paneKey,
    leafId
  )
  if (!agent) {
    return null
  }
  const executionHostId =
    getKnownExecutionHostIdForWorktree(state, args.tab.worktreeId) ?? LOCAL_EXECUTION_HOST_ID
  if (!canHostSwitchEmptyCliToChat(executionHostId, statuses)) {
    return null
  }
  const tab = findLastTabWithId(state.tabsByWorktree, args.tab.worktreeId, args.tab.id)
  const routeStore = { ...state, hostStatuses: statuses }
  const feasible = CLI_CONVERSATION_ADOPTING_AGENTS[agent].some((candidate) =>
    structuredAgentSessionLaunchFeasible(routeStore, {
      agent: candidate,
      workspace: {
        kind: workspaceKindForWorktreeId(args.tab.worktreeId),
        worktreeId: args.tab.worktreeId
      },
      settings: state.settings,
      ...(tab?.startupCwd ? { tuiCustomization: { cwd: tab.startupCwd } } : {})
    })
  )
  if (!feasible) {
    return null
  }
  return {
    tabId: args.tab.id,
    workspaceId: args.tab.worktreeId,
    paneKey: args.paneKey,
    agent,
    executionHostId
  }
}

export function useEmptyCliToChatPending(target: EmptyCliToChatTarget | null): boolean {
  return useSyncExternalStore(
    subscribePending,
    () => !!target && pendingKeys.has(pendingKeyFor(target)),
    () => false
  )
}

export function isEmptyCliToChatPending(target: EmptyCliToChatTarget): boolean {
  return pendingKeys.has(pendingKeyFor(target))
}

export async function runEmptyCliToChatSwitch(target: EmptyCliToChatTarget): Promise<void> {
  const lockKey = pendingKeyFor(target)
  if (pendingKeys.has(lockKey)) {
    return
  }
  pendingKeys.add(lockKey)
  notifyPendingChanged()
  try {
    const agent = await adoptingAgentOnHost(
      target.agent,
      target.workspaceId,
      target.executionHostId
    )
    if (
      !findLastTabWithId(useAppStore.getState().tabsByWorktree, target.workspaceId, target.tabId)
    ) {
      return
    }
    const plan = adoptAgentSessionLaunchVerdict({
      route: 'structured-native-chat',
      requestId: createNonSecureContextUuid(),
      agent,
      worktreeId: target.workspaceId,
      executionHostId: target.executionHostId
    })
    let resolveOpened: ((tabId: string | null) => void) | undefined
    const tabOpened = new Promise<string | null>((resolve) => {
      resolveOpened = resolve
    })
    const launch = beginStructuredAgentSessionProvisionalLaunch({
      plan,
      hooks: {},
      afterTabId: target.tabId,
      onTabOpenSettled: (tabId) => {
        resolveOpened?.(tabId)
      }
    })
    if (!launch) {
      return
    }
    const openedTabId = await tabOpened
    if (!openedTabId) {
      return
    }
    const currentState = useAppStore.getState()
    if (!findLastTabWithId(currentState.tabsByWorktree, target.workspaceId, target.tabId)) {
      return
    }
    const layout = currentState.terminalLayoutsByTabId[target.tabId]
    if (layout?.root?.type === 'split') {
      const leafId = leafIdFromPaneKey(target.tabId, target.paneKey)
      if (leafId) {
        closeMountedTerminalLeaf(target.tabId, leafId)
      }
      return
    }
    const parsedHost = parseExecutionHostId(target.executionHostId)
    if (parsedHost?.kind === 'runtime' && isWebRuntimeSessionActive(parsedHost.environmentId)) {
      closeTerminalTab(target.tabId, {
        reason: 'user',
        force: true,
        skipRunningProcessConfirm: true,
        captureRecentlyClosed: false,
        preserveWorktreeSelection: true
      })
      return
    }
    currentState.closeTab(target.tabId, {
      reason: 'user',
      captureRecentlyClosed: false,
      preserveWorktreeSelection: true
    })
  } catch (error) {
    console.warn('[empty-cli-to-chat-switch] failed to switch empty CLI pane to native chat', error)
  } finally {
    pendingKeys.delete(lockKey)
    notifyPendingChanged()
  }
}
