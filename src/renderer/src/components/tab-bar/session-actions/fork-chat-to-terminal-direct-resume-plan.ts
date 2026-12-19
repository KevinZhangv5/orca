import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import { createNonSecureContextUuid as createBrowserUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import {
  isResumableTuiAgent,
  type ResumableTuiAgent
} from '../../../../../shared/agent-session/lifecycle/agent-session-resume'
import {
  createStructuredAgentSessionOperationId,
  structuredAgentSessionPayloadFingerprint
} from '../../../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import type {
  AgentStatusEntry,
  AgentType
} from '../../../../../shared/agent-status/contracts/agent-status-types'
import {
  AI_VAULT_SINGLE_HOST_LIST_TIMEOUT_MS,
  isAiVaultAgent,
  isAiVaultScanCancelledError,
  type AiVaultListArgs,
  type AiVaultListResult
} from '../../../../../shared/ai-vault/contracts/ai-vault-types'
import {
  buildAiVaultLocalResumeStartup,
  type AiVaultResumeCommandSession,
  type AiVaultResumeLaunchSettings,
  type AiVaultResumeStartup
} from '../../../../../shared/ai-vault/resume/ai-vault-resume-startup'
import {
  LOCAL_EXECUTION_HOST_ID,
  parseExecutionHostId,
  type ExecutionHostScope
} from '../../../../../shared/execution-host/execution-host'
import { chatPaneKey } from '../../../../../shared/agent-session/view/chat-pane-address'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import type { TerminalTab } from '../../../../../shared/workspace-layout/terminal-tab-types'
import { waitForPromiseWithSignal } from '../../../../../shared/concurrency/abort-signal-reason'
import { findStructuredAgentSessionReadOwner } from '@/components/native-chat/session/structured/read/structured-agent-session-read-owner-registry'
import { callStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-call'
import { structuredAgentSessionTargetForHost } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { matchesWebSessionIntentOwner } from '@/runtime/web-session-tabs-sync/identity/web-runtime-session-environment'
import type { WebSessionIntentOwner } from '@/runtime/web-session-tabs-sync/identity/web-session-intent-owner'
import { resolveAiVaultResumeHost } from '@/lib/agent-session/resume/history/ai-vault-resume-command'
import { getAiVaultResumeWorkspaceExecutionHostId } from '@/lib/agent-session/resume/history/ai-vault-resume-target'
import { conversationHostUnavailableError } from '@/lib/agent-session/resume/history/ai-vault-session-fork-startup'
import { resolveAiVaultTargetWorkspacePath } from '../../right-sidebar/ai-vault/session-actions/ai-vault-session-launch-target'
import { resolveAiVaultHostScopeDefaults } from '../../right-sidebar/ai-vault/scope/ai-vault-host-scope'
import { resolveAiVaultPanelSessionListRequest } from '../../right-sidebar/ai-vault/scanning/ai-vault-panel-session-list-request'
import {
  lookupTabSessionHistoryRow,
  type NativeChatCliForkIdentity,
  type NativeChatTabSession
} from './tab-session-history-switch'

const STREAM_STOP_WAIT_TIMEOUT_MS = 1_500

export type DirectResumeChatIdentity = NativeChatCliForkIdentity

export function canDirectResumeChatInTerminal(
  agent: AgentType | undefined
): agent is ResumableTuiAgent {
  return isResumableTuiAgent(agent)
}

export function resolveDirectResumeChatIdentity(
  state: AppState,
  {
    tab,
    nativeChat
  }: { tab: Pick<TerminalTab, 'id' | 'worktreeId'>; nativeChat: NativeChatTabSession }
): DirectResumeChatIdentity | null {
  if (
    !canDirectResumeChatInTerminal(nativeChat.agent) ||
    !resolveAiVaultTargetWorkspacePath(state, tab.worktreeId)
  ) {
    return null
  }
  const hostId = getAiVaultResumeWorkspaceExecutionHostId(state, tab.worktreeId)
  const scope = resolveAiVaultHostScopeDefaults(hostId, tab.worktreeId).defaultExecutionHostScope
  const allowed =
    scope === LOCAL_EXECUTION_HOST_ID || parseExecutionHostId(scope)?.kind === 'runtime'
  return allowed
    ? { workspaceId: tab.worktreeId, sessionId: nativeChat.sessionId, executionHostScope: scope }
    : null
}

export function collectMatchingChatTabIds(args: {
  tabs: readonly Pick<Tab, 'id' | 'contentType' | 'entityId' | 'executionHostId'>[]
  agentStatusByPaneKey: ReadonlyMap<string, Pick<AgentStatusEntry, 'providerSession'>>
  sourceTabId: string
  sessionId: string
  providerSessionId?: string | null
  executionHostId?: string | null
}): string[] {
  const providerId = args.providerSessionId?.trim() || null
  const matches = args.tabs
    .filter(
      (tab) =>
        tab.contentType === 'agent-session' &&
        (!args.executionHostId ||
          !tab.executionHostId ||
          tab.executionHostId === args.executionHostId) &&
        (tab.entityId === args.sessionId ||
          (Boolean(providerId) &&
            args.agentStatusByPaneKey.get(chatPaneKey(tab.entityId))?.providerSession?.id ===
              providerId))
    )
    .map((tab) => tab.id)
  return Array.from(new Set([args.sourceTabId, ...matches]))
}

export function computeTabReorderToIndex(
  tabOrder: readonly string[],
  tabId: string,
  targetIndex: number
): string[] | null {
  const currentIndex = tabOrder.indexOf(tabId)
  if (currentIndex === -1) {
    return null
  }
  const rest = tabOrder.filter((id) => id !== tabId)
  const clamped = Math.max(0, Math.min(targetIndex, rest.length))
  return clamped === currentIndex
    ? null
    : [...rest.slice(0, clamped), tabId, ...rest.slice(clamped)]
}

export function buildDirectResumeStartup(args: {
  state: AppState
  worktreeId: string
  session: AiVaultResumeCommandSession
  settings: AiVaultResumeLaunchSettings | null | undefined
  owner?: WebSessionIntentOwner | null
}): AiVaultResumeStartup {
  if (args.owner && !matchesWebSessionIntentOwner(args.owner)) {
    throw conversationHostUnavailableError()
  }
  const host = resolveAiVaultResumeHost(args)
  return {
    ...buildAiVaultLocalResumeStartup({
      session: args.session,
      host,
      settings: args.settings,
      embedCwd: false
    }),
    agent: args.session.agent
  }
}

export async function resolveResumeSessionForChat(args: {
  state: AppState
  identity: DirectResumeChatIdentity
  agent: ResumableTuiAgent
  cwd: string
  owner: WebSessionIntentOwner | null
  signal: AbortSignal
  isCurrent: () => boolean
}): Promise<AiVaultResumeCommandSession | null> {
  const { state, identity, agent, cwd, owner, signal, isCurrent } = args
  const host = parseExecutionHostId(identity.executionHostScope)
  const target = structuredAgentSessionTargetForHost(identity.executionHostScope)
  const ownerSession = findStructuredAgentSessionReadOwner(
    identity.sessionId,
    target
  )?.getSnapshot().providerSession
  const ps = ownerSession?.id?.trim()
    ? ownerSession
    : state.agentStatusByPaneKey.get(chatPaneKey(identity.sessionId))?.providerSession
  const okFile = (agent !== 'pi' && agent !== 'prime-agent') || Boolean(ps?.transcriptPath?.trim())
  const local: AiVaultResumeCommandSession | null =
    ps?.id?.trim() && okFile && isAiVaultAgent(agent)
      ? {
          agent,
          sessionId: ps.id,
          cwd,
          codexHome: null,
          ...(host ? { executionHostId: host.id } : {}),
          ...(ps.transcriptPath ? { filePath: ps.transcriptPath } : {})
        }
      : null
  if (local && agent !== 'codex') {
    return local
  }
  if (!host || (host.kind !== 'local' && host.kind !== 'runtime')) {
    return local
  }
  const rpcTarget =
    host.kind === 'runtime'
      ? { kind: 'environment' as const, environmentId: host.environmentId }
      : { kind: 'local' as const }
  const request = resolveAiVaultPanelSessionListRequest(state, identity.workspaceId)
  const list = (listArgs: AiVaultListArgs): Promise<AiVaultListResult> =>
    waitForPromiseWithSignal(
      host.kind === 'local'
        ? window.api.aiVault.listSessions(listArgs)
        : callRuntimeRpc<AiVaultListResult>(
            rpcTarget,
            'aiVault.listSessions',
            { ...listArgs, executionHostId: host.id },
            {
              timeoutMs: AI_VAULT_SINGLE_HOST_LIST_TIMEOUT_MS,
              signal,
              expectedEnvironmentPairingRevision: owner?.pairingRevision
            }
          ),
      signal
    )
  try {
    const row = await lookupTabSessionHistoryRow(
      { kind: 'chat', workspaceId: identity.workspaceId, sessionId: identity.sessionId, request },
      list,
      {
        requestToken: createBrowserUuid(),
        isCancelled: () => signal.aborted || !isCurrent(),
        userRequested: false
      }
    )
    if (!row?.sessionId?.trim()) {
      return local
    }
    return {
      agent: row.agent,
      sessionId: row.sessionId,
      cwd: row.cwd ?? cwd,
      codexHome: row.codexHome ?? null,
      executionHostId: row.executionHostId ?? host.id,
      ...(row.filePath ? { filePath: row.filePath } : {})
    }
  } catch (error) {
    if (signal.aborted || isAiVaultScanCancelledError(error)) {
      return local
    }
    throw error
  }
}

export async function stopStreamingChatIfNeeded(
  sessionId: string,
  hostScope: ExecutionHostScope,
  signal: AbortSignal
): Promise<void> {
  const target = structuredAgentSessionTargetForHost(hostScope)
  const owner = target ? findStructuredAgentSessionReadOwner(sessionId, target) : null
  const working = (s: AppState) =>
    s.agentStatusByPaneKey.get(chatPaneKey(sessionId))?.state === 'working' ||
    owner?.getSnapshot().state.working === true
  if (!working(useAppStore.getState())) {
    return
  }
  const fence = owner?.getSnapshot().state.fence
  if (target && typeof fence === 'number' && fence > 0) {
    await callStructuredAgentSession(
      target,
      'agentSession.cancel',
      {
        envelope: {
          sessionId,
          clientOperationId: createStructuredAgentSessionOperationId(createBrowserUuid),
          expectedRuntimeFence: fence,
          payloadFingerprint: structuredAgentSessionPayloadFingerprint({
            method: 'agentSession.cancel',
            sessionId,
            fields: {}
          })
        }
      },
      { signal }
    ).catch(() => {})
  }
  if (signal.aborted || !working(useAppStore.getState())) {
    return
  }
  await waitForPromiseWithSignal(
    new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer)
        unsub()
        resolve()
      }
      const timer = setTimeout(done, STREAM_STOP_WAIT_TIMEOUT_MS)
      const unsub = useAppStore.subscribe((next) => {
        if (!working(next)) {
          done()
        }
      })
    }),
    signal
  ).catch(() => {})
}

export function restoreTabToOriginalIndex(
  worktreeId: string,
  tabId: string,
  groupId: string | undefined,
  index: number
): void {
  if (index < 0) {
    return
  }
  const state = useAppStore.getState()
  const groups = state.groupsByWorktree[worktreeId] ?? []
  const group =
    (groupId ? groups.find((g) => g.id === groupId) : undefined) ??
    groups.find((g) => g.tabOrder.includes(tabId))
  const nextOrder = group ? computeTabReorderToIndex(group.tabOrder, tabId, index) : null
  if (group && nextOrder) {
    state.reorderUnifiedTabs(group.id, nextOrder, { recordInteraction: false })
  }
}
