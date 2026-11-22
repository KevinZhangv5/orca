import type { HostSectionRow } from '../../../../../../shared/sidebar-list/hosts/host-section-rows'
import { getWorktreeExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { getWorktreeHostIdentity } from '../../../../../../shared/worktree/host-qualified-identity'
import { isGitRepoKind } from '../../../../../../shared/repository/repo-kind'
import type { WorktreeOccurrencePlan } from '../../../../../../shared/sidebar-list/lineage/worktree-occurrence-plan'
import type { DetectedWorktreeListResult, Worktree } from '../../../../../../shared/worktree/types'
import type { WorktreeItemRow } from './renderable-rows'

export function getSingleWorktreeProjects({
  rows,
  worktrees,
  detectedByRepo,
  occurrencePlan,
  renamingWorktreeId
}: {
  rows: readonly HostSectionRow[]
  worktrees: readonly Worktree[]
  detectedByRepo: Readonly<Record<string, DetectedWorktreeListResult>>
  occurrencePlan?: WorktreeOccurrencePlan<Worktree>
  renamingWorktreeId?: string
}): ReadonlyMap<HostSectionRow, WorktreeItemRow> {
  const knownByRepo = new Map<string, Worktree[]>()
  for (const worktree of worktrees) {
    const known = knownByRepo.get(worktree.repoId)
    if (known) {
      known.push(worktree)
    } else {
      knownByRepo.set(worktree.repoId, [worktree])
    }
  }
  const singles = new Map<HostSectionRow, WorktreeItemRow>()
  for (const row of rows) {
    if (row.type !== 'header' || !row.repo || row.count !== 1) {
      continue
    }
    const repo = row.repo
    const host = row.hostId ?? getWorktreeExecutionHostId({}, repo)
    const belongsToHost = (worktree: Worktree): boolean =>
      getWorktreeExecutionHostId(worktree, repo) === host
    const known = knownByRepo.get(repo.id)?.filter(belongsToHost) ?? []
    const worktree = known[0]
    if (!worktree || known.length !== 1 || worktree.id === renamingWorktreeId) {
      continue
    }
    if (isGitRepoKind(repo)) {
      const detected = detectedByRepo[repo.id]
      const scanned = detected?.worktrees.filter(belongsToHost)
      if (!detected?.authoritative || scanned?.length !== 1 || scanned[0].id !== worktree.id) {
        continue
      }
    }
    const identity = getWorktreeHostIdentity(worktree)
    const occurrence = occurrencePlan?.bySection
      .get(row.key)
      ?.find((entry) => getWorktreeHostIdentity(entry.row) === identity)
    if (!occurrence || occurrence.depth !== 0 || occurrence.childCount !== 0) {
      continue
    }
    singles.set(row, {
      type: 'item',
      occurrence,
      rowKey: occurrence.key,
      sectionKey: occurrence.sectionKey,
      worktree,
      repo,
      depth: 0,
      groupDepth: row.projectGroupDepth ?? 0,
      isLastLineageChild: occurrence.isLastChild,
      lineageChildCount: 0
    })
  }
  return singles
}
