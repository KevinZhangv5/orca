import { isTuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent-config'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import type { openStructuredAgentSessionProvisionalTab } from '@/lib/agent-session/launch/structured-agent-session-launch-surface'
import type { openExistingStructuredSession } from '@/lib/agent-session/open/open-existing-structured-session'
import {
  createRecentlyClosedTabPositionIndex,
  restoreRecentlyClosedTabPosition
} from '../../slices/tabs/recently-closed-tab-position'
import type { AppState } from '../../types'
import type { ClosedTerminalTabSnapshot } from './recently-closed-terminal-tabs'
import {
  buildClosedAgentTerminalPendingStartup,
  safeHostId,
  type ClosedNativeChatRecord
} from './fork-recently-closed-agent-reopen-startup'

export {
  buildClosedAgentTerminalPendingStartup,
  captureClosedTerminalAgentMeta,
  captureClosedTerminalAgentMetaPatch,
  remapClosedAgentTerminalMeta,
  type ClosedAgentTerminalMeta,
  type ClosedNativeChatRecord
} from './fork-recently-closed-agent-reopen-startup'

export type ReopenClosedNativeChatDeps = {
  openProvisionalTab?: typeof openStructuredAgentSessionProvisionalTab
  openExistingSession?: typeof openExistingStructuredSession
}

export const MAX_RECENT_CLOSED_AGENT_RECORDS = 10

const closedNativeChatRecords = new Map<string, ClosedNativeChatRecord[]>()
const syncedWorktreeLifecycleStores = new WeakSet<object>()

function chatMap(): Map<string, ClosedNativeChatRecord[]> {
  return closedNativeChatRecords
}

export function reopenClosedAgentTerminalSnapshot(
  get: () => AppState,
  worktreeId: string,
  snapshot: ClosedTerminalTabSnapshot
): boolean {
  if (!snapshot.agentMeta) {
    return false
  }
  try {
    const startup = buildClosedAgentTerminalPendingStartup(get(), worktreeId, snapshot)
    if (!startup) {
      return false
    }
    const { cwd, ...pendingStartup } = startup
    const tab = get().createTab(worktreeId, snapshot.position?.groupId, snapshot.shellOverride, {
      ...(cwd ? { startupCwd: cwd } : {}),
      ...(snapshot.customTitle || snapshot.color || snapshot.position ? { drawLocally: true } : {}),
      activate: true,
      pendingStartup
    })
    if (snapshot.customTitle) {
      get().setTabCustomTitle(tab.id, snapshot.customTitle)
    }
    if (snapshot.color) {
      get().setTabColor(tab.id, snapshot.color)
    }
    get().setActiveTabType('terminal', worktreeId)
    restoreRecentlyClosedTabPosition(get, worktreeId, tab.id, snapshot.position)
    return true
  } catch {
    return false
  }
}

export function pushClosedNativeChatRecord(
  worktreeId: string,
  record: ClosedNativeChatRecord
): void {
  const map = chatMap()
  const deduped = (map.get(worktreeId) ?? []).filter(
    (entry) => entry.sessionId !== record.sessionId
  )
  map.set(worktreeId, [record, ...deduped].slice(0, MAX_RECENT_CLOSED_AGENT_RECORDS))
}

export function popClosedNativeChatRecord(worktreeId: string): ClosedNativeChatRecord | undefined {
  const map = chatMap()
  const stack = map.get(worktreeId)
  if (!stack?.length) {
    return undefined
  }
  const [record, ...rest] = stack
  if (rest.length === 0) {
    map.delete(worktreeId)
  } else {
    map.set(worktreeId, rest)
  }
  return record
}

export const peekClosedNativeChatRecords = (
  worktreeId: string
): readonly ClosedNativeChatRecord[] => chatMap().get(worktreeId) ?? []

export function renameClosedNativeChatWorktree(oldWorktreeId: string, newWorktreeId: string): void {
  const map = chatMap()
  const records = oldWorktreeId !== newWorktreeId ? map.get(oldWorktreeId) : undefined
  if (!records) {
    return
  }
  map.delete(oldWorktreeId)
  const seen = new Set<string>()
  const merged = [...records, ...(map.get(newWorktreeId) ?? [])].filter((entry) =>
    seen.has(entry.sessionId) ? false : (seen.add(entry.sessionId), true)
  )
  map.set(newWorktreeId, merged.slice(0, MAX_RECENT_CLOSED_AGENT_RECORDS))
}

export const clearClosedNativeChatWorktree = (worktreeId: string): void => {
  chatMap().delete(worktreeId)
}

export const resetClosedNativeChatRecords = (): void => {
  chatMap().clear()
}

export function syncClosedNativeChatWorktreeLifecycle(
  store:
    | { subscribe?: (listener: (state: AppState, prev: AppState) => void) => () => void }
    | undefined
): void {
  if (!store || typeof store.subscribe !== 'function' || syncedWorktreeLifecycleStores.has(store)) {
    return
  }
  syncedWorktreeLifecycleStores.add(store)
  store.subscribe((state, prev) => {
    const prevMap = prev.recentlyClosedTabKindsByWorktree
    const nextMap = state.recentlyClosedTabKindsByWorktree
    if (prevMap === nextMap || !prevMap || !nextMap) {
      return
    }
    const added = Object.keys(nextMap).filter((id) => !(id in prevMap))
    for (const oldId of Object.keys(prevMap)) {
      if (oldId in nextMap) {
        continue
      }
      const renamedTo = added.find((newId) => nextMap[newId] === prevMap[oldId])
      if (renamedTo) {
        renameClosedNativeChatWorktree(oldId, renamedTo)
      } else {
        clearClosedNativeChatWorktree(oldId)
      }
    }
  })
}

export function recordClosedNativeChatTab(
  set: (updater: (state: AppState) => Partial<AppState>) => void,
  state: AppState,
  worktreeId: string,
  tab: Tab,
  opts?: { recordClose?: 'user' | 'cleanup'; provisional?: boolean; retainedChatView?: boolean }
): boolean {
  if (
    tab.contentType !== 'agent-session' ||
    opts?.recordClose === 'cleanup' ||
    opts?.provisional ||
    opts?.retainedChatView ||
    !tab.agentSessionAgent ||
    !isTuiAgent(tab.agentSessionAgent)
  ) {
    return false
  }
  const executionHostId =
    tab.executionHostId ?? safeHostId(state, worktreeId) ?? LOCAL_EXECUTION_HOST_ID
  const position = createRecentlyClosedTabPositionIndex(state, worktreeId).positionFor(
    tab.entityId,
    tab.id
  )
  pushClosedNativeChatRecord(worktreeId, {
    sessionId: tab.entityId,
    agent: tab.agentSessionAgent,
    executionHostId,
    ...(tab.customLabel ? { customTitle: tab.customLabel } : {}),
    ...(tab.color ? { color: tab.color } : {}),
    ...(position ? { position } : {})
  })
  set((s) => ({
    recentlyClosedTabKindsByWorktree: {
      ...s.recentlyClosedTabKindsByWorktree,
      [worktreeId]: [
        'agent-session' as const,
        ...(s.recentlyClosedTabKindsByWorktree?.[worktreeId] ?? [])
      ].slice(0, 30)
    }
  }))
  return true
}

export function reopenClosedNativeChatTab(
  get: () => AppState,
  worktreeId: string,
  deps?: ReopenClosedNativeChatDeps
): boolean {
  const record = popClosedNativeChatRecord(worktreeId)
  if (!record) {
    return false
  }
  const applyOpened = (
    openProvisional: typeof openStructuredAgentSessionProvisionalTab,
    openExisting: typeof openExistingStructuredSession
  ): void => {
    const opened = openProvisional({
      worktreeId,
      executionHostId: record.executionHostId,
      sessionId: record.sessionId,
      agent: record.agent,
      ...(record.position?.groupId ? { targetGroupId: record.position.groupId } : {}),
      activate: true
    })
    void openExisting(
      { workspaceId: worktreeId, sessionId: record.sessionId },
      { present: () => {} }
    ).catch(() => {})
    const tabId =
      opened && 'id' in opened
        ? opened.id
        : (get().unifiedTabsByWorktree?.[worktreeId]?.find(
            (t) => t.contentType === 'agent-session' && t.entityId === record.sessionId
          )?.id ?? null)
    if (tabId && record.customTitle) {
      get().setTabCustomLabel?.(tabId, record.customTitle)
    }
    if (tabId && record.color) {
      get().setUnifiedTabColor?.(tabId, record.color)
    }
    restoreRecentlyClosedTabPosition(get, worktreeId, record.sessionId, record.position)
  }
  try {
    if (deps?.openProvisionalTab && deps?.openExistingSession) {
      applyOpened(deps.openProvisionalTab, deps.openExistingSession)
      return true
    }
    void Promise.all([
      deps?.openProvisionalTab
        ? Promise.resolve(deps.openProvisionalTab)
        : import('@/lib/agent-session/launch/structured-agent-session-launch-surface').then(
            (m) => m.openStructuredAgentSessionProvisionalTab
          ),
      deps?.openExistingSession
        ? Promise.resolve(deps.openExistingSession)
        : import('@/lib/agent-session/open/open-existing-structured-session').then(
            (m) => m.openExistingStructuredSession
          )
    ])
      .then(([openProvisional, openExisting]) => applyOpened(openProvisional, openExisting))
      .catch(() => {})
    return true
  } catch {
    return false
  }
}
