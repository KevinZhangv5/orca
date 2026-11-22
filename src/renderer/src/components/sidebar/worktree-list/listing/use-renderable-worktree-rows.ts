import { useMemo } from 'react'
import { useAppStore } from '@/store'
import { selectDetectedWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import type { VirtualizedWorktreeViewportProps } from '../viewport/viewport-props'
import { getSingleWorktreeProjects } from './single-worktree-projects'
import { buildRenderableRows } from './renderable-rows'

export function useRenderableWorktreeRows({
  rows,
  groupBy,
  allWorktrees,
  occurrencePlan,
  pendingRevealWorktree
}: VirtualizedWorktreeViewportProps) {
  const detectedByRepo = useAppStore(selectDetectedWorktreesByRepo)
  const renameRequest = useAppStore((s) => s.renamingWorktreeId)
  const renamingWorktreeId = pendingRevealWorktree?.beginRename
    ? pendingRevealWorktree.worktreeId
    : renameRequest?.worktreeId
  return useMemo(() => {
    const singles =
      groupBy === 'repo' && allWorktrees && detectedByRepo
        ? getSingleWorktreeProjects({
            rows,
            worktrees: allWorktrees,
            detectedByRepo,
            occurrencePlan,
            renamingWorktreeId
          })
        : undefined
    return buildRenderableRows(rows, singles)
  }, [rows, groupBy, allWorktrees, detectedByRepo, occurrencePlan, renamingWorktreeId])
}
