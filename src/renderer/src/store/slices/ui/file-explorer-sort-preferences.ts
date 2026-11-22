import { DEFAULT_FILE_EXPLORER_SORT } from '../../../components/right-sidebar/file-explorer-sort'
import type { UISlice, UISliceSet } from './ui-slice-contract'

export function createFileExplorerSortPreferences(
  set: UISliceSet
): Pick<UISlice, 'fileExplorerSortByWorktree' | 'setFileExplorerSortForWorktree'> {
  return {
    fileExplorerSortByWorktree: {},
    setFileExplorerSortForWorktree: (worktreeId, sort) =>
      set((s) => {
        if (!worktreeId) {
          return s
        }
        const current = s.fileExplorerSortByWorktree[worktreeId] ?? DEFAULT_FILE_EXPLORER_SORT
        if (current.key === sort.key && current.direction === sort.direction) {
          return s
        }
        const next = { ...s.fileExplorerSortByWorktree }
        // Why: name-ascending is the default; only persist worktrees that moved off it.
        if (
          sort.key === DEFAULT_FILE_EXPLORER_SORT.key &&
          sort.direction === DEFAULT_FILE_EXPLORER_SORT.direction
        ) {
          delete next[worktreeId]
        } else {
          next[worktreeId] = sort
        }
        return { fileExplorerSortByWorktree: next }
      })
  }
}
