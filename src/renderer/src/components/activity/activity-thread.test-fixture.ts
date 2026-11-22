import type { Repo } from '../../../../shared/repository/repo-types'
import { makePaneKey } from '../../../../shared/workspace-layout/stable-pane-id'
import type { TerminalTab } from '../../../../shared/workspace-layout/terminal-tab-types'
import type { Worktree } from '../../../../shared/worktree/types'

export const LEAF_ID = '11111111-1111-4111-8111-111111111111'
export const LEAF_ID_2 = '22222222-2222-4222-8222-222222222222'
export const LEAF_ID_3 = '33333333-3333-4333-8333-333333333333'
export const LEAF_ID_UNKNOWN = '44444444-4444-4444-8444-444444444444'
export const LEAF_ID_A1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
export const LEAF_ID_B1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'
export const LEAF_ID_A2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
export const PANE_KEY = makePaneKey('tab-1', LEAF_ID)
export const PANE_KEY_2 = makePaneKey('tab-2', LEAF_ID_2)
export const PANE_KEY_3 = makePaneKey('tab-3', LEAF_ID_3)
export const UNKNOWN_PANE_KEY = makePaneKey('tab-unknown', LEAF_ID_UNKNOWN)
export const PANE_KEY_A1 = makePaneKey('tab-a1', LEAF_ID_A1)
export const PANE_KEY_B1 = makePaneKey('tab-b1', LEAF_ID_B1)
export const PANE_KEY_A2 = makePaneKey('tab-a2', LEAF_ID_A2)

export function makeRepo(): Repo {
  return {
    id: 'repo-1',
    path: '/repo',
    displayName: 'Repo',
    badgeColor: '#000',
    addedAt: 1
  }
}

export function makeWorktree(): Worktree {
  return {
    id: 'wt-1',
    repoId: 'repo-1',
    path: '/repo/wt-1',
    head: 'abc123',
    branch: 'feature',
    isBare: false,
    isMainWorktree: false,
    displayName: 'feature',
    comment: '',
    linkedIssue: null,
    linkedPR: null,
    linkedLinearIssue: null,
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 1
  }
}

export function makeTab(): TerminalTab {
  return {
    id: 'tab-1',
    ptyId: 'pty-1',
    worktreeId: 'wt-1',
    title: 'Claude',
    customTitle: null,
    color: null,
    sortOrder: 0,
    createdAt: 1
  }
}

export function makeWorktreeWithId(id: string, repoId = 'repo-1', displayName = id): Worktree {
  return {
    ...makeWorktree(),
    id,
    repoId,
    path: `/repo/${id}`,
    displayName
  }
}

export function makeTabWithIds(id: string, worktreeId: string, title = id): TerminalTab {
  return {
    ...makeTab(),
    id,
    ptyId: `pty-${id}`,
    worktreeId,
    title
  }
}
