import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../../shared/worktree/types'

export type RepoHeaderNewTabTargetWorktree = {
  worktreeId: string
  worktree?: Worktree
}

export function resolveRepoHeaderNewTabTargetWorktree(args: {
  repo: Repo
  singleWorktreeId?: string
  activeWorktreeId: string | null
  worktreesByRepo: Readonly<Record<string, readonly Worktree[] | undefined>>
}): RepoHeaderNewTabTargetWorktree | null {
  const worktrees = args.worktreesByRepo[args.repo.id] ?? []

  if (args.singleWorktreeId) {
    const matched = worktrees.find((worktree) => worktree.id === args.singleWorktreeId)
    return matched
      ? { worktreeId: matched.id, worktree: matched }
      : { worktreeId: args.singleWorktreeId }
  }

  if (args.activeWorktreeId) {
    const active = worktrees.find((worktree) => worktree.id === args.activeWorktreeId)
    if (active) {
      return { worktreeId: active.id, worktree: active }
    }
  }

  const main = worktrees.find((worktree) => worktree.isMainWorktree)
  if (main) {
    return { worktreeId: main.id, worktree: main }
  }

  const first = worktrees[0]
  if (first) {
    return { worktreeId: first.id, worktree: first }
  }

  return null
}
