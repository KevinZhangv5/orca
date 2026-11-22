import { describe, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import type { AppState } from '@/store/types'
import { toAppSshPtyId } from '../../../../shared/remote-runtime/ssh/ssh-pty-id'
import { toRemoteRuntimePtyId } from '../../../../shared/remote-runtime/remote-runtime-pty-id'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { folderWorkspaceToWorktree } from '../../../../shared/folder-workspaces/folder-workspace-worktree'
import {
  LEAF_ID,
  LEAF_ID_2,
  PANE_KEY,
  makeRepo,
  makeTab,
  makeWorktree
} from './activity-thread.test-fixture'
import {
  buildActivityThreadQuickReplyCard,
  resolveActivityThreadQuickReplyTarget
} from './activity-thread-quick-reply'
import type { AgentPaneThread } from './threads/activity-thread-types'

function scenario(
  hostId: ExecutionHostId,
  ptyId: string
): { state: AppState; thread: AgentPaneThread } {
  const worktree = { ...makeWorktree(), hostId }
  const repo = { ...makeRepo(), executionHostId: hostId }
  const tab = { ...makeTab(), ptyId: 'sibling-pty' }
  return {
    thread: {
      paneKey: PANE_KEY,
      paneTitle: '继续',
      worktree,
      repo,
      tab,
      agentType: 'codex',
      currentAgentState: null,
      currentAgentEntry: null,
      responsePreview: '',
      latestTimestamp: 100,
      latestEvent: null,
      events: [],
      unread: true
    },
    state: {
      ...useAppStore.getInitialState(),
      repos: [repo],
      worktreesByRepo: { [repo.id]: [worktree] },
      tabsByWorktree: { [worktree.id]: [tab] },
      ptyIdsByTabId: { [tab.id]: ['sibling-pty', ptyId] },
      terminalLayoutsByTabId: {
        [tab.id]: {
          root: {
            type: 'split',
            direction: 'vertical',
            first: { type: 'leaf', leafId: LEAF_ID },
            second: { type: 'leaf', leafId: LEAF_ID_2 }
          },
          activeLeafId: LEAF_ID_2,
          expandedLeafId: null,
          ptyIdsByLeafId: { [LEAF_ID]: ptyId, [LEAF_ID_2]: 'sibling-pty' }
        }
      }
    }
  }
}

describe('activity quick reply', () => {
  it.each([
    ['local', 'target-pty', 'local'],
    ['ssh:devbox', toAppSshPtyId('devbox', 'target-pty'), 'ssh'],
    ['runtime:host-a', toRemoteRuntimePtyId('target-pty', 'host-a'), 'remote']
  ] as const)(
    'uses the clicked leaf and %s transport even with a different active pane',
    (hostId, ptyId, hostKind) => {
      const { state, thread } = scenario(hostId, ptyId)
      expect(buildActivityThreadQuickReplyCard(state, thread)).toMatchObject({
        worktreeId: thread.worktree.id,
        tabId: thread.tab.id,
        leafId: LEAF_ID,
        executionHostId: hostId,
        hostKind,
        ptyId,
        activityState: 'done',
        terminalInput: expect.any(Object)
      })
    }
  )

  it.each([
    ['local', toAppSshPtyId('devbox', 'target-pty')],
    ['ssh:devbox', 'unqualified-pty'],
    ['ssh:devbox', toAppSshPtyId('another-host', 'target-pty')],
    ['runtime:host-a', toRemoteRuntimePtyId('target-pty')],
    ['runtime:host-a', toRemoteRuntimePtyId('target-pty', 'host-b')]
  ] as const)('rejects a foreign or unqualified PTY for %s', (hostId, ptyId) => {
    const { state, thread } = scenario(hostId, ptyId)
    expect(resolveActivityThreadQuickReplyTarget(state, thread)).toBeNull()
  })

  it('refuses a stale leaf binding even with a live sibling and tab-level PTY', () => {
    const { state, thread } = scenario('local', 'exited-pty')
    state.ptyIdsByTabId[thread.tab.id] = ['sibling-pty']
    expect(resolveActivityThreadQuickReplyTarget(state, thread)).toBeNull()
  })

  it('refuses a PTY published for two leaves', () => {
    const { state, thread } = scenario('local', 'sibling-pty')
    expect(resolveActivityThreadQuickReplyTarget(state, thread)).toBeNull()
  })

  it('resolves a folder workspace from its own catalog and routes to its paired host', () => {
    const ptyId = toRemoteRuntimePtyId('target-pty', 'host-a')
    const { state, thread } = scenario('runtime:host-a', ptyId)
    const folder = makeFolderWorkspace({ executionHostId: 'runtime:host-a' })
    const worktree = folderWorkspaceToWorktree(folder)
    const tab = { ...thread.tab, worktreeId: worktree.id }
    state.repos = []
    state.worktreesByRepo = {}
    state.folderWorkspaces = [folder]
    state.tabsByWorktree = { [worktree.id]: [tab] }

    expect(
      buildActivityThreadQuickReplyCard(state, { ...thread, tab, worktree, repo: null })
    ).toMatchObject({
      worktreeId: worktree.id,
      executionHostId: 'runtime:host-a',
      hostKind: 'remote',
      ptyId
    })
  })

  it('binds an SSH workspace proxied by a paired host to that host’s preview transport', () => {
    const ptyId = toRemoteRuntimePtyId('target-pty', 'hub-a')
    const { state, thread } = scenario('ssh:devbox', ptyId)
    const worktree = { ...thread.worktree, runtimeOwnerEnvironmentId: 'hub-a' }
    state.worktreesByRepo[worktree.repoId] = [worktree]
    expect(resolveActivityThreadQuickReplyTarget(state, { ...thread, worktree })).toMatchObject({
      ptyId,
      hostKind: 'remote',
      executionHostId: 'ssh:devbox'
    })
    state.worktreesByRepo = {
      ...state.worktreesByRepo,
      [worktree.repoId]: [worktree, { ...worktree, runtimeOwnerEnvironmentId: 'hub-b' }]
    }
    expect(resolveActivityThreadQuickReplyTarget(state, { ...thread, worktree })).toBeNull()
  })
})
