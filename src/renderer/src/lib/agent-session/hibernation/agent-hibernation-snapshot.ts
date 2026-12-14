import { getAllDrivers, getDriverForPty } from '../../pane-manager/mobile-driver-state'
import {
  getForegroundTerminalTabIds,
  getForegroundTerminalTabLastSeenAtById
} from '../../../components/terminal-pane/parking/retention/foreground-terminal-tabs'
import {
  getHibernationBoundaryResolvedAtByPaneKey,
  getHibernationPtyBindingFirstSeenAtByPaneKey
} from './agent-hibernation-pane-age'
import {
  mergePendingTerminalInputActivity,
  readLastTerminalInputAt
} from '../../terminal/input/terminal-input-activity-coalescing'
import {
  mergeKeyedTerminalInputActivity,
  readKeyedTerminalInputAt
} from '@/store/keyed-subscriptions/terminal-input-activity-store'
import { getRuntimeLivenessTargetWorktrees } from './agent-hibernation-host-evidence'
import type { HostPtyEvidence } from './agent-hibernation-host-evidence'
import type { AgentHibernationRuntimeOwner } from './agent-hibernation-runtime-owner'
import type { AgentHibernationPlannerSnapshot } from './agent-hibernation-planner-snapshot'
import type { AppState } from '@/store/types'
import { parsePaneKey } from '../../../../../shared/workspace-layout/stable-pane-id'
import { toRuntimePtyId } from './agent-hibernation-pane-eligibility'
import type { TerminalTab } from '../../../../../shared/workspace-layout/terminal-tab-types'
import { ReplacedListLookup } from './replaced-list-lookup'

// A one-pane re-check finds its tab and its bound process without re-reading a sibling's edit.
const paneTabs = new ReplacedListLookup<TerminalTab>((tab) => tab.id)
const paneBindings = new ReplacedListLookup<string>((ptyId) => ptyId)

const NO_BINDINGS: readonly string[] = []

/** Narrows a re-check to the one pane about to sleep, under the owner its sleep was asked of. */
export type AgentHibernationTargetPane = {
  tabId: string
  paneKey: string
  owner: AgentHibernationRuntimeOwner
}

/** The target pane's own process, under its window and runtime ids: siblings in its split are not read. */
function panePtyIds(state: AppState, pane: AgentHibernationTargetPane): string[] {
  const leafId = parsePaneKey(pane.paneKey)?.leafId
  const ptyId = leafId ? state.terminalLayoutsByTabId[pane.tabId]?.ptyIdsByLeafId?.[leafId] : null
  return ptyId ? [...new Set([ptyId, toRuntimePtyId(ptyId)])] : []
}

/** The pane's tab bound to just the pane's own live process; a read-only plan input, not a layout write. */
function paneTabBindings(
  state: AppState,
  pane: AgentHibernationTargetPane
): Record<string, string[]> {
  const bound = state.ptyIdsByTabId[pane.tabId] ?? NO_BINDINGS
  // The planner reads bound processes under their runtime id, so one of the pane's ids is enough.
  const live = panePtyIds(state, pane).find((id) => paneBindings.find(bound, id) !== undefined)
  return Object.fromEntries([[pane.tabId, live ? [live] : []]])
}

export function buildAgentHibernationSnapshot(
  state: AppState,
  now: number,
  hostEvidence: HostPtyEvidence,
  targetWorktreeId?: string,
  pane?: AgentHibernationTargetPane
): AgentHibernationPlannerSnapshot {
  const worktreeTabs = targetWorktreeId ? (state.tabsByWorktree[targetWorktreeId] ?? []) : []
  const paneTab = pane ? paneTabs.find(worktreeTabs, pane.tabId) : undefined
  const ptyIdsByTabId = pane ? paneTabBindings(state, pane) : state.ptyIdsByTabId
  return {
    settings: state.settings,
    activeWorktreeId: state.activeWorktreeId,
    foregroundTerminalTabIds: getForegroundTerminalTabIds(),
    tabsByWorktree: targetWorktreeId
      ? {
          [targetWorktreeId]: pane ? (paneTab ? [paneTab] : []) : worktreeTabs
        }
      : state.tabsByWorktree,
    terminalLayoutsByTabId: state.terminalLayoutsByTabId,
    // A one-pane plan sees its tab's live processes as just its own, so no tab-wide set is built.
    ptyIdsByTabId,
    runtimeLivePtyIdsByWorktreeId: hostEvidence.runtimeLivePtyIdsByWorktreeId,
    // Union fresh owners with pre-await targets so newly resolved workspaces fail closed without host evidence; never narrow that set.
    runtimeLivenessRequiredWorktreeIds: [
      ...new Set([
        ...hostEvidence.runtimeLivenessRequiredWorktreeIds,
        ...getRuntimeLivenessTargetWorktrees(state, targetWorktreeId, pane?.owner).keys()
      ])
    ],
    // A one-pane check reads only its own process's driver and its own input stamp.
    inUsePtyIds: pane
      ? panePtyIds(state, pane).filter((ptyId) => getDriverForPty(ptyId).kind === 'mobile')
      : [...getAllDrivers()]
          .filter(([, driver]) => driver.kind === 'mobile')
          .map(([ptyId]) => ptyId),
    agentStatusByPaneKey: pane
      ? new Map([[pane.paneKey, state.agentStatusByPaneKey.get(pane.paneKey)]])
      : state.agentStatusByPaneKey,
    sleepingAgentSessionsByPaneKey: state.sleepingAgentSessionsByPaneKey,
    // Why: input stamps live in the keyed input store (plus any legacy pending stamps), so planning sees every keystroke without global store broadcasts.
    lastTerminalInputAtByPaneKey: pane
      ? {
          [pane.paneKey]: readKeyedTerminalInputAt(
            {
              [pane.paneKey]: readLastTerminalInputAt(
                state.lastTerminalInputAtByPaneKey,
                pane.paneKey
              )
            },
            pane.paneKey
          )
        }
      : mergeKeyedTerminalInputActivity(
          mergePendingTerminalInputActivity(state.lastTerminalInputAtByPaneKey)
        ),
    attentionByWorktreeId: hostEvidence.attentionByWorktreeId,
    foregroundTerminalLastSeenAtByTabId: getForegroundTerminalTabLastSeenAtById(pane?.tabId),
    ptyBindingFirstSeenAtByPaneKey: getHibernationPtyBindingFirstSeenAtByPaneKey(pane?.paneKey),
    boundaryResolvedAtByPaneKey: getHibernationBoundaryResolvedAtByPaneKey(pane?.paneKey),
    now
  }
}

export function clearAgentHibernationSnapshotCaches(): void {
  paneTabs.clear()
  paneBindings.clear()
}
