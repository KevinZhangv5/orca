import { describe, expect, it } from 'vitest'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../../shared/worktree/types'
import { resolveRepoHeaderNewTabTargetWorktree } from './fork-repo-header-target-worktree'

const REPO = { id: 'repo-1' } as Repo

function makeWorktree(id: string, isMainWorktree = false): Worktree {
  return { id, repoId: REPO.id, isMainWorktree } as Worktree
}

describe('resolveRepoHeaderNewTabTargetWorktree', () => {
  it('prefers singleWorktreeId over active, main, and first worktree', () => {
    const active = makeWorktree('wt-active')
    const main = makeWorktree('wt-main', true)
    const single = makeWorktree('wt-single')

    expect(
      resolveRepoHeaderNewTabTargetWorktree({
        repo: REPO,
        singleWorktreeId: single.id,
        activeWorktreeId: active.id,
        worktreesByRepo: { [REPO.id]: [active, main, single] }
      })
    ).toEqual({ worktreeId: 'wt-single', worktree: single })
  })

  it('prefers activeWorktreeId in repo over main and first', () => {
    const first = makeWorktree('wt-first')
    const main = makeWorktree('wt-main', true)
    const active = makeWorktree('wt-active')

    expect(
      resolveRepoHeaderNewTabTargetWorktree({
        repo: REPO,
        activeWorktreeId: active.id,
        worktreesByRepo: { [REPO.id]: [first, main, active] }
      })
    ).toEqual({ worktreeId: 'wt-active', worktree: active })
  })

  it('falls back to main worktree when active worktree belongs to another repo', () => {
    const first = makeWorktree('wt-first')
    const main = makeWorktree('wt-main', true)

    expect(
      resolveRepoHeaderNewTabTargetWorktree({
        repo: REPO,
        activeWorktreeId: 'other-repo-wt',
        worktreesByRepo: { [REPO.id]: [first, main] }
      })
    ).toEqual({ worktreeId: 'wt-main', worktree: main })
  })

  it('falls back to first worktree when no main worktree exists', () => {
    const first = makeWorktree('wt-first')
    const second = makeWorktree('wt-second')

    expect(
      resolveRepoHeaderNewTabTargetWorktree({
        repo: REPO,
        activeWorktreeId: null,
        worktreesByRepo: { [REPO.id]: [first, second] }
      })
    ).toEqual({ worktreeId: 'wt-first', worktree: first })
  })

  it('returns null when repo has no worktrees and no singleWorktreeId', () => {
    expect(
      resolveRepoHeaderNewTabTargetWorktree({
        repo: REPO,
        activeWorktreeId: null,
        worktreesByRepo: { [REPO.id]: [] }
      })
    ).toBeNull()
  })
})
