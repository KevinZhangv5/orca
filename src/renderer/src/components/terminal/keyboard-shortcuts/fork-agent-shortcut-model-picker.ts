import { useSyncExternalStore } from 'react'
import { launchAgentInNewTabWithOutcome } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab'
import {
  resolveQuickModelLaunchSessionOptions,
  type QuickModelChoice,
  type QuickModelSelection
} from '@/components/agent/fork-model-picker-catalog'
import type { AgentTabLaunchContext } from '../../../lib/agent-session/launch/pane/agent-tab-launch-context'
import { getAgentSessionOptionCatalog } from '../../../../../shared/agent-session/options/agent-session-option-catalog'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { sourceControlActionAgentPicksModel } from '../../../../../shared/source-control/ai/recipes/source-control-action-options'

export type PendingAgentShortcutModelPick = {
  agent: TuiAgent
  worktreeId: string
  context: AgentTabLaunchContext
}

let pendingPick: PendingAgentShortcutModelPick | null = null
const listeners = new Set<() => void>()

function emitChange(): void {
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(): PendingAgentShortcutModelPick | null {
  return pendingPick
}

function takePendingPick(): PendingAgentShortcutModelPick | null {
  const current = pendingPick
  if (!current) {
    return null
  }
  pendingPick = null
  emitChange()
  return current
}

export function supportsShortcutModelPicker(agent: TuiAgent): boolean {
  return (
    sourceControlActionAgentPicksModel(agent) &&
    Boolean(getAgentSessionOptionCatalog(agent)?.modelApply)
  )
}

export function requestAgentShortcutModelPick(
  worktreeId: string,
  agent: TuiAgent,
  context: AgentTabLaunchContext
): boolean {
  if (!supportsShortcutModelPicker(agent)) {
    return false
  }
  if (pendingPick) {
    pendingPick.context.focusIntent.cancel()
  }
  pendingPick = { agent, worktreeId, context }
  emitChange()
  return true
}

export function confirmAgentShortcutModelPick(
  selection: QuickModelSelection,
  choice: QuickModelChoice
): void {
  const pending = takePendingPick()
  if (!pending) {
    return
  }
  const sessionOptions = resolveQuickModelLaunchSessionOptions(
    pending.agent,
    choice,
    selection.effort
  )
  launchAgentInNewTabWithOutcome({
    requestId: createNonSecureContextUuid(),
    focusIntent: pending.context.focusIntent,
    agent: pending.agent,
    worktreeId: pending.worktreeId,
    groupId: pending.context.groupId,
    sessionOptions,
    chatSessionOptions: sessionOptions,
    launchSource: 'shortcut'
  })
}

export function cancelAgentShortcutModelPick(): void {
  const pending = takePendingPick()
  pending?.context.focusIntent.cancel()
}

export function usePendingAgentShortcutModelPick(): PendingAgentShortcutModelPick | null {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
