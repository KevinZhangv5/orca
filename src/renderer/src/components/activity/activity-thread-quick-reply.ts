import type { AppState } from '@/store/types'
import { resolveTerminalTabPtyOwnership } from '@/lib/workspace/tabs/terminal-tab-for-pty-id'
import { resolveWorktreeOperationRouteForHost } from '@/lib/workspace/ownership/worktree-operation-route'
import {
  LOCAL_EXECUTION_HOST_ID,
  parseExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import {
  isRemoteRuntimePtyId,
  parseRemoteRuntimePtyId
} from '../../../../shared/remote-runtime/remote-runtime-pty-id'
import { parseAppSshPtyId } from '../../../../shared/remote-runtime/ssh/ssh-pty-id'
import type { DashboardCardHostKind } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import type { AgentTerminalDialogCard } from '../dashboard/terminal-preview/AgentTerminalDialog'
import {
  getDashboardTerminalPreviewPtyId,
  resolveDashboardCardTerminalInput
} from '../dashboard/snapshot/dashboard-card-terminal-input'
import { readDashboardClientHost } from '../dashboard/snapshot/dashboard-client-host'
import {
  getActivityThreadExecutionHostId,
  hasActivityThreadWorkspace
} from './thread-list/activity-thread-actions'
import { activityThreadStatusId } from './threads/activity-thread-presentation'
import { resolveActivityThreadTerminalTarget } from './activity-thread-terminal-target'
import type { AgentPaneThread } from './threads/activity-thread-types'

export type OpenActivityThreadQuickReply = (
  thread: AgentPaneThread,
  trigger: HTMLButtonElement
) => void

export function resolveActivityThreadQuickReplyTarget(state: AppState, thread: AgentPaneThread) {
  const target = resolveActivityThreadTerminalTarget(state, thread)
  if (!target || thread.migrationUnsupportedPtyId) {
    return null
  }
  const { tab, layout, leafId } = target
  const ptyId = getDashboardTerminalPreviewPtyId(layout, leafId, state.ptyIdsByTabId[tab.id])
  if (
    !ptyId ||
    Object.entries(layout.ptyIdsByLeafId ?? {}).some(
      ([leaf, id]) => leaf !== leafId && id === ptyId
    )
  ) {
    return null
  }
  const { id: worktreeId } = thread.worktree
  const tabOwner = resolveTerminalTabPtyOwnership(state, worktreeId, ptyId)
  if (tabOwner.kind !== 'owned' || tabOwner.tabId !== tab.id) {
    return null
  }
  const defaultHostId = LOCAL_EXECUTION_HOST_ID
  const executionHostId = getActivityThreadExecutionHostId(thread, defaultHostId)
  if (!hasActivityThreadWorkspace(thread, { ...state, defaultHostId })) {
    return null
  }
  const route = resolveWorktreeOperationRouteForHost(state, worktreeId, executionHostId)
  if (!route) {
    return null
  }
  const host = parseExecutionHostId(route.executionHostId)
  const remotePty = parseRemoteRuntimePtyId(ptyId)
  const sshPty = parseAppSshPtyId(ptyId)
  // Unqualified legacy remote IDs cannot be used by the dashboard preview transport.
  const hostKind: DashboardCardHostKind | false = route.runtimeEnvironmentId
    ? remotePty?.environmentId === route.runtimeEnvironmentId &&
      Boolean(remotePty.handle) &&
      'remote'
    : host?.kind === 'ssh'
      ? sshPty?.connectionId === host.targetId && 'ssh'
      : host?.kind === 'local' &&
        !isRemoteRuntimePtyId(ptyId) &&
        !ptyId.startsWith('ssh:') &&
        'local'
  return hostKind ? { tab, leafId, ptyId, executionHostId, hostKind } : null
}

export function buildActivityThreadQuickReplyCard(
  state: AppState,
  thread: AgentPaneThread
): AgentTerminalDialogCard | null {
  const target = resolveActivityThreadQuickReplyTarget(state, thread)
  if (!target) {
    return null
  }
  const { tab, leafId, ptyId, executionHostId, hostKind } = target
  const worktreeId = thread.worktree.id
  const clientHost = readDashboardClientHost()
  return {
    repoId: thread.worktree.repoId,
    worktreeId,
    tabId: tab.id,
    leafId,
    ptyId,
    executionHostId,
    hostKind,
    agentType: thread.agentType,
    activityState: activityThreadStatusId(thread),
    worktreeName: thread.worktree.displayName,
    terminalInput: resolveDashboardCardTerminalInput(state, {
      ptyId,
      worktreeId,
      paneKey: thread.paneKey,
      cwd: tab.startupCwd ?? thread.worktree.path,
      shellOverride: tab.shellOverride,
      launchAgent: tab.launchAgent,
      clientPlatform: clientHost.platform,
      userAgent: clientHost.userAgent,
      osRelease: clientHost.osRelease,
      executionHostId
    })
  }
}
