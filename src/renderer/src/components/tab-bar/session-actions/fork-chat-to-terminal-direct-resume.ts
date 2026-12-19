import { useSyncExternalStore } from 'react'
import { useAppStore } from '@/store/index'
import { readIpcErrorMessage } from '@/runtime/errors/ipc-error'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import type { AgentType } from '../../../../../shared/agent-status/contracts/agent-status-types'
import { isAiVaultAgent } from '../../../../../shared/ai-vault/contracts/ai-vault-types'
import type { ExecutionHostScope } from '../../../../../shared/execution-host/execution-host'
import type { TerminalTab } from '../../../../../shared/workspace-layout/terminal-tab-types'
import { matchesWebSessionIntentOwner } from '@/runtime/web-session-tabs-sync/identity/web-runtime-session-environment'
import {
  captureAiVaultCliForkOwner,
  readAiVaultCliForkLaunchSettings
} from '@/lib/agent-session/resume/history/ai-vault-session-fork-startup'
import { launchAiVaultSessionAndReveal } from '@/lib/agent-session/resume/history/launch-ai-vault-session-and-reveal'
import { launchAgentInNewTabWithOutcome } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab'
import { resolveAiVaultTargetWorkspacePath } from '../../right-sidebar/ai-vault/session-actions/ai-vault-session-launch-target'
import { notifyAiVaultSessionPreparationFailure } from '../../right-sidebar/ai-vault/session-actions/ai-vault-session-launch-feedback'
import { describeAiVaultCliForkFailure } from '../../right-sidebar/ai-vault/session-actions/ai-vault-session-cli-fork'
import type { NativeChatTabSession } from './tab-session-history-switch'
import {
  buildDirectResumeStartup,
  canDirectResumeChatInTerminal,
  collectMatchingChatTabIds,
  computeTabReorderToIndex,
  resolveDirectResumeChatIdentity,
  resolveResumeSessionForChat,
  restoreTabToOriginalIndex,
  stopStreamingChatIfNeeded,
  type DirectResumeChatIdentity
} from './fork-chat-to-terminal-direct-resume-plan'

export {
  buildDirectResumeStartup,
  canDirectResumeChatInTerminal,
  collectMatchingChatTabIds,
  computeTabReorderToIndex,
  resolveDirectResumeChatIdentity,
  type DirectResumeChatIdentity
}

type PendingSubject = { executionHostScope: ExecutionHostScope; sessionId: string }

const pendingByKey = new Map<string, AbortController>()
const listeners = new Set<() => void>()

function emitPendingChange(): void {
  for (const listener of listeners) {
    listener()
  }
}

function pendingKeyFor(subject: PendingSubject): string {
  return `${subject.executionHostScope}\0${subject.sessionId}`
}

function subscribePending(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function isDirectResumeChatPending(subject: PendingSubject | null): boolean {
  return subject !== null && pendingByKey.has(pendingKeyFor(subject))
}

export function useDirectResumeChatPending(subject: PendingSubject | null): boolean {
  return useSyncExternalStore(
    subscribePending,
    () => isDirectResumeChatPending(subject),
    () => false
  )
}

export async function runDirectResumeChatInTerminal({
  tab,
  nativeChat,
  agent,
  onComplete
}: {
  tab: Pick<TerminalTab, 'id' | 'worktreeId'>
  nativeChat: NativeChatTabSession
  agent: AgentType | undefined
  onComplete?: () => void
}): Promise<void> {
  const get = useAppStore.getState
  const resolvedAgent = canDirectResumeChatInTerminal(agent)
    ? agent
    : canDirectResumeChatInTerminal(nativeChat.agent)
      ? nativeChat.agent
      : null
  const identity = resolvedAgent
    ? resolveDirectResumeChatIdentity(get(), { tab, nativeChat })
    : null
  const cwd = identity ? resolveAiVaultTargetWorkspacePath(get(), identity.workspaceId) : null
  const key = identity ? pendingKeyFor(identity) : ''
  const owner = identity ? captureAiVaultCliForkOwner(identity.executionHostScope) : null
  const controller = new AbortController()
  const signal = controller.signal
  const isCurrent = () =>
    Boolean(identity) &&
    !signal.aborted &&
    (!owner || matchesWebSessionIntentOwner(owner)) &&
    Boolean(
      get().unifiedTabsByWorktree[tab.worktreeId]?.some(
        (candidate) =>
          candidate.id === tab.id &&
          candidate.contentType === 'agent-session' &&
          candidate.entityId === identity!.sessionId
      )
    )

  if (!resolvedAgent || !identity || !cwd || pendingByKey.has(key) || !isCurrent()) {
    if (!key || !pendingByKey.has(key)) {
      onComplete?.()
    }
    return
  }

  pendingByKey.set(key, controller)
  emitPendingChange()
  try {
    const settings = await readAiVaultCliForkLaunchSettings({
      owner,
      localSettings: get().settings,
      signal
    })
    const session = isCurrent()
      ? await resolveResumeSessionForChat({
          state: get(),
          identity,
          agent: resolvedAgent,
          cwd,
          owner,
          signal,
          isCurrent
        })
      : null
    if (!isCurrent()) {
      return
    }
    await stopStreamingChatIfNeeded(identity.sessionId, identity.executionHostScope, signal)
    if (!isCurrent()) {
      return
    }

    const before = get()
    const ws = identity.workspaceId
    const tabs = before.unifiedTabsByWorktree[ws] ?? []
    const executionHostId =
      tabs.find((candidate) => candidate.id === tab.id)?.executionHostId ??
      identity.executionHostScope
    const toClose = collectMatchingChatTabIds({
      tabs,
      agentStatusByPaneKey: before.agentStatusByPaneKey,
      sourceTabId: tab.id,
      sessionId: identity.sessionId,
      providerSessionId: session?.sessionId,
      executionHostId
    })
    const srcGroup = (before.groupsByWorktree[ws] ?? []).find((g) => g.tabOrder.includes(tab.id))
    const rawIdx = srcGroup ? srcGroup.tabOrder.indexOf(tab.id) : -1
    const targetIdx =
      rawIdx >= 0
        ? srcGroup!.tabOrder.slice(0, rawIdx).filter((id) => !toClose.includes(id)).length
        : -1

    for (const closeId of toClose) {
      before.closeUnifiedTab(closeId, { recordClose: 'cleanup', preserveWorktreeSelection: true })
    }

    const after = get()
    const groupId = after.groupsByWorktree[ws]?.some((g) => g.id === srcGroup?.id)
      ? srcGroup!.id
      : undefined
    let terminalTabId: string | null = null
    if (session && isAiVaultAgent(session.agent)) {
      const startup = buildDirectResumeStartup({
        state: after,
        worktreeId: ws,
        session,
        settings,
        owner
      })
      terminalTabId = await launchAiVaultSessionAndReveal(
        { worktreeId: ws, ...startup, agent: session.agent, targetGroupId: groupId },
        describeAiVaultCliForkFailure
      )
    } else {
      const outcome = launchAgentInNewTabWithOutcome({
        agent: resolvedAgent,
        worktreeId: ws,
        requestId: createNonSecureContextUuid(),
        requestedSurface: 'terminal',
        groupId,
        initialCwd: cwd
      })
      terminalTabId =
        outcome && !('refused' in outcome) && outcome.surface.kind === 'local-terminal'
          ? outcome.surface.tabId
          : null
    }
    if (terminalTabId) {
      restoreTabToOriginalIndex(ws, terminalTabId, groupId, targetIdx)
    }
  } catch (error) {
    if (pendingByKey.get(key) === controller && isAiVaultAgent(resolvedAgent)) {
      notifyAiVaultSessionPreparationFailure(
        new Error(readIpcErrorMessage(error)),
        resolvedAgent,
        describeAiVaultCliForkFailure
      )
    }
  } finally {
    if (pendingByKey.get(key) === controller) {
      pendingByKey.delete(key)
      emitPendingChange()
    }
    onComplete?.()
  }
}
