import type { AppState } from '@/store/types'
import { resolveTerminalPtyOwner } from './terminal-worktree-route'
import { toAgentHibernationRuntimeOwner } from './agent-hibernation-runtime-owner'
import { callRuntimeRpc } from '@/runtime/runtime-rpc-client'
import { toRuntimeWorktreeSelector } from '@/runtime/runtime-worktree-selector'
import type {
  RuntimeTerminalListResult,
  RuntimeTerminalSummary
} from '../../../shared/runtime-types'
import { getEntryTabId } from './agent-hibernation-pane-eligibility'

export type RuntimePtyLivenessSample = {
  runtimeLivePtyIdsByWorktreeId: Record<string, string[]>
  runtimeLivenessRequiredWorktreeIds: string[]
}

export function resolveAgentHibernationRuntimeOwner(state: AppState, worktreeId: string) {
  const tabs = state.tabsByWorktree[worktreeId] ?? []
  const ptyIds = tabs.flatMap((tab) => state.ptyIdsByTabId[tab.id] ?? [])
  return toAgentHibernationRuntimeOwner(resolveTerminalPtyOwner(state, worktreeId), ptyIds)
}

/** Worktree → owning runtime; `null` means liveness is required but no host can be asked. */
export function getRuntimeLivenessTargetWorktrees(
  state: AppState,
  targetWorktreeId?: string
): Map<string, string | null> {
  const targets = new Map<string, string | null>()
  const worktreeIds = targetWorktreeId
    ? Object.hasOwn(state.tabsByWorktree, targetWorktreeId)
      ? [targetWorktreeId]
      : []
    : Object.keys(state.tabsByWorktree)
  for (const worktreeId of worktreeIds) {
    const owner = resolveAgentHibernationRuntimeOwner(state, worktreeId)
    if (owner.kind !== 'non-runtime') {
      targets.set(worktreeId, owner.kind === 'runtime' ? owner.environmentId : null)
    }
  }
  return targets
}

function getTypedRuntimePtyId(terminal: RuntimeTerminalSummary): string | null {
  if (terminal.ptyId) {
    return terminal.ptyId
  }
  if (terminal.tabId.startsWith('pty:') && terminal.tabId === terminal.leafId) {
    return terminal.tabId.slice('pty:'.length) || null
  }
  return null
}

export async function collectRuntimePtyLiveness(
  state: AppState,
  targetWorktreeId?: string
): Promise<RuntimePtyLivenessSample> {
  const targets = getRuntimeLivenessTargetWorktrees(state, targetWorktreeId)
  const runtimeLivePtyIdsByWorktreeId: Record<string, string[]> = {}
  const runtimeLivenessRequiredWorktreeIds = [...targets.keys()]
  if (targets.size === 0) {
    // Why: an all-local install has nothing to ask, so it must not pay the status scan below.
    return {
      runtimeLivePtyIdsByWorktreeId,
      runtimeLivenessRequiredWorktreeIds
    }
  }
  const completedTabIds = new Set<string>()
  for (const entry of Object.values(state.agentStatusByPaneKey)) {
    const tabId = entry?.state === 'done' ? getEntryTabId(entry) : null
    if (tabId) {
      completedTabIds.add(tabId)
    }
  }
  await Promise.all(
    [...targets].map(async ([worktreeId, runtimeEnvironmentId]) => {
      if (
        !runtimeEnvironmentId ||
        !state.tabsByWorktree[worktreeId]?.some((tab) => completedTabIds.has(tab.id))
      ) {
        // Skipped owners still require host evidence if an agent completes during this pass.
        return
      }
      try {
        const result = await callRuntimeRpc<RuntimeTerminalListResult>(
          { kind: 'environment', environmentId: runtimeEnvironmentId },
          'terminal.list',
          {
            worktree: toRuntimeWorktreeSelector(worktreeId),
            limit: 10_000,
            requireFreshPtyLiveness: true,
            includeVisualLayouts: false
          },
          { timeoutMs: 10_000 }
        )
        if (result.truncated) {
          return
        }
        const ptyIds = new Set<string>()
        for (const terminal of result.terminals) {
          if (!terminal.connected || terminal.worktreeId !== worktreeId) {
            continue
          }
          const ptyId = getTypedRuntimePtyId(terminal)
          if (ptyId) {
            ptyIds.add(ptyId)
          }
        }
        runtimeLivePtyIdsByWorktreeId[worktreeId] = [...ptyIds].sort()
      } catch {
        // Omit stale runtime evidence so the planner fails closed for this pass.
      }
    })
  )
  return {
    runtimeLivePtyIdsByWorktreeId,
    runtimeLivenessRequiredWorktreeIds
  }
}
