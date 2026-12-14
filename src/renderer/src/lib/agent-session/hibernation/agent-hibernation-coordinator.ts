import { trackAgentPaneSleep } from '@/store/terminals/agent-pane-sleep-in-flight'
import { useAppStore } from '@/store/index'
import {
  getEffectiveAgentHibernationIdleMs,
  planAgentHibernationCandidates
} from './agent-hibernation-planner'
import type { AgentHibernationCandidate } from './agent-hibernation-planner'
import { confirmAgentHibernationCandidates } from './agent-hibernation-confirmation'
import type { AgentHibernationConfirmationState } from './agent-hibernation-confirmation'
import { getAgentHibernationOutputSignature } from './agent-hibernation-output-activity'
import { observeHibernationPtyBindings } from './agent-hibernation-pane-age'
import {
  collectHostPtyEvidence,
  resolveAgentHibernationRuntimeOwner
} from './agent-hibernation-host-evidence'
import {
  getWindowParkVisible,
  subscribeWindowParkVisibility
} from '../../window-activity/window-park-visibility'
import { parsePaneKey } from '../../../../../shared/workspace-layout/stable-pane-id'
import {
  buildAgentHibernationSnapshot,
  clearAgentHibernationSnapshotCaches,
  type AgentHibernationTargetPane
} from './agent-hibernation-snapshot'

export const AGENT_HIBERNATION_TICK_MS = 60 * 1000

type IntervalHandle = ReturnType<typeof setInterval>

type AgentHibernationCoordinatorOptions = {
  intervalMs?: number
  now?: () => number
}

type AgentHibernationCoordinatorState = {
  interval: IntervalHandle | null
  unsubscribeVisibility: (() => void) | null
  confirmationState: AgentHibernationConfirmationState
  tickInFlight: boolean
  shuttingDownCandidateIds: Set<string>
  /** Candidates main refused while their mail waits, asked again after a doubling delay. */
  refusedCandidates: Map<string, { retryAt: number; delayMs: number }>
  now: () => number
}

const MAX_REFUSED_RETRY_MS = 16 * 60_000

const coordinator: AgentHibernationCoordinatorState = {
  interval: null,
  unsubscribeVisibility: null,
  confirmationState: {},
  tickInFlight: false,
  shuttingDownCandidateIds: new Set(),
  refusedCandidates: new Map(),
  now: () => Date.now()
}

async function currentCandidates(
  now: number,
  targetWorktreeId?: string,
  pane?: AgentHibernationTargetPane
) {
  const hostEvidence = await collectHostPtyEvidence(
    useAppStore.getState(),
    targetWorktreeId,
    pane?.paneKey,
    pane?.owner
  )
  const freshState = useAppStore.getState()
  // Sample binding ages from the plan’s state so a first-seen pane cannot already qualify as long-idle.
  // A one-pane re-check skips it: an unsampled binding fails closed, and the next tick samples it.
  if (!pane) {
    observeHibernationPtyBindings({
      tabsByWorktree: freshState.tabsByWorktree,
      terminalLayoutsByTabId: freshState.terminalLayoutsByTabId,
      now,
      idleMs: getEffectiveAgentHibernationIdleMs(freshState.settings?.agentHibernationIdleMs)
    })
  }
  return planAgentHibernationCandidates(
    buildAgentHibernationSnapshot(freshState, now, hostEvidence, targetWorktreeId, pane)
  )
    .filter((candidate) => {
      const owner =
        pane?.owner ?? resolveAgentHibernationRuntimeOwner(freshState, candidate.worktreeId)
      return (
        owner.kind === 'non-runtime' ||
        (owner.kind === 'runtime' && candidate.expectedRuntimePtyIds.length === 1)
      )
    })
    .map((candidate) => ({
      ...candidate,
      // Require output silence after the first confirmation: a done status does not prove the session stopped working.
      signature: `${candidate.signature}|output:${getAgentHibernationOutputSignature(candidate.paneKeys)}`
    }))
}

async function hibernatePaneIfStillEligible(
  confirmedCandidate: AgentHibernationCandidate,
  exact?: { stillEligible: () => boolean; now: () => number }
): Promise<void> {
  const { id, worktreeId } = confirmedCandidate
  const refused = coordinator.refusedCandidates.get(id)
  if (
    coordinator.shuttingDownCandidateIds.has(id) ||
    (refused && coordinator.now() < refused.retryAt)
  ) {
    return
  }
  // Only the pane’s owner can authorize teardown; global sweeps cause C×W runtime listings for C candidates.
  // Both checks and the stop share one owner: the stop is asked of it, so an unrelated edit during
  // admission doesn't settle a two-host workspace's owner again.
  const owner = resolveAgentHibernationRuntimeOwner(useAppStore.getState(), worktreeId)
  const stillEligible = async () => {
    if (exact?.stillEligible() === false) {
      return false
    }
    return (
      await currentCandidates(exact?.now() ?? coordinator.now(), worktreeId, {
        tabId: confirmedCandidate.tabId,
        paneKey: confirmedCandidate.paneKey,
        owner
      })
    ).some(
      (candidate) =>
        candidate.id === confirmedCandidate.id &&
        candidate.signature === confirmedCandidate.signature
    )
  }
  if (!(await stillEligible()) || coordinator.shuttingDownCandidateIds.has(id)) {
    return
  }
  coordinator.shuttingDownCandidateIds.add(id)
  try {
    const state = useAppStore.getState()
    await trackAgentPaneSleep(confirmedCandidate.paneKey, () =>
      state.shutdownCompletedAgentPaneForHibernation(worktreeId, {
        paneKey: confirmedCandidate.paneKey,
        tabId: confirmedCandidate.tabId,
        leafId: confirmedCandidate.leafId,
        ptyId: confirmedCandidate.targetPtyIds[0],
        stillEligible,
        ...(owner.kind === 'runtime'
          ? { expectedRuntimePtyId: confirmedCandidate.expectedRuntimePtyIds[0] }
          : {})
      })
    )
    coordinator.refusedCandidates.delete(id)
  } catch (err) {
    // Main refuses while orchestration mail or a Dispatch is in flight; ask again later, less often.
    if (String(err).includes('orchestration_busy')) {
      const delayMs = Math.min(
        (refused?.delayMs ?? AGENT_HIBERNATION_TICK_MS) * 2,
        MAX_REFUSED_RETRY_MS
      )
      coordinator.refusedCandidates.set(id, { retryAt: coordinator.now() + delayMs, delayMs })
      return
    }
    // The user came back to the pane while main admitted the sleep: it is no longer a candidate.
    if (!String(err).includes('agent_hibernation_candidate_changed')) {
      console.warn('[agent-hibernation] failed to hibernate agent pane:', id, err)
    }
  } finally {
    coordinator.shuttingDownCandidateIds.delete(id)
  }
}

/** The 30-day close policy shares confirmation and shutdown with experimental hibernation. */
export async function confirmAndHibernateExactCompletedPane(args: {
  worktreeId: string
  paneKey: string
  previous: AgentHibernationConfirmationState
  stillEligible: () => boolean
  verifyOwner: () => Promise<boolean>
}): Promise<AgentHibernationConfirmationState> {
  const tabId = parsePaneKey(args.paneKey)?.tabId
  const owner = resolveAgentHibernationRuntimeOwner(useAppStore.getState(), args.worktreeId)
  const candidates = await currentCandidates(
    Date.now(),
    args.worktreeId,
    tabId ? { tabId, paneKey: args.paneKey, owner } : undefined
  )
  if (!args.stillEligible()) {
    return {}
  }
  const { confirmationState, candidates: confirmed } = confirmAgentHibernationCandidates(
    args.previous,
    candidates
  )
  if (confirmed[0] && (await args.verifyOwner()) && args.stillEligible()) {
    await hibernatePaneIfStillEligible(confirmed[0], {
      now: Date.now,
      stillEligible: args.stillEligible
    })
  }
  return confirmationState
}

export async function runAgentHibernationTick(): Promise<void> {
  if (coordinator.tickInFlight) {
    return
  }
  coordinator.tickInFlight = true
  try {
    const candidates = await currentCandidates(coordinator.now())
    const ids = new Set(candidates.map((candidate) => candidate.id))
    for (const id of coordinator.refusedCandidates.keys()) {
      if (!ids.has(id)) {
        coordinator.refusedCandidates.delete(id)
      }
    }
    const plan = confirmAgentHibernationCandidates(coordinator.confirmationState, candidates)
    coordinator.confirmationState = plan.confirmationState
    // Drain sequentially to bound liveness/stop RPCs, keep tickInFlight through completion, and revalidate each candidate against a fresh plan.
    for (const candidate of plan.candidates) {
      await hibernatePaneIfStillEligible(candidate)
    }
  } finally {
    coordinator.tickInFlight = false
  }
}

export function startAgentHibernationCoordinator(
  options: AgentHibernationCoordinatorOptions = {}
): () => void {
  if (coordinator.interval !== null) {
    return stopAgentHibernationCoordinator
  }
  coordinator.now = options.now ?? (() => Date.now())
  const intervalMs = options.intervalMs ?? AGENT_HIBERNATION_TICK_MS
  coordinator.interval = setInterval(() => {
    // Reclaim only while park-visible; macOS can leave raw visibilityState stuck hidden, suppressing all later reclaim.
    if (!getWindowParkVisible()) {
      return
    }
    void runAgentHibernationTick()
  }, intervalMs)
  // Recheck on resume so two consecutive confirmations cannot span the hidden gap.
  coordinator.unsubscribeVisibility = subscribeWindowParkVisibility(() => {
    if (getWindowParkVisible()) {
      void runAgentHibernationTick()
    }
  })
  return stopAgentHibernationCoordinator
}

export function stopAgentHibernationCoordinator(): void {
  if (coordinator.interval !== null) {
    clearInterval(coordinator.interval)
    coordinator.interval = null
  }
  coordinator.unsubscribeVisibility?.()
  coordinator.unsubscribeVisibility = null
  coordinator.confirmationState = {}
  coordinator.refusedCandidates.clear()
  clearAgentHibernationSnapshotCaches()
}
