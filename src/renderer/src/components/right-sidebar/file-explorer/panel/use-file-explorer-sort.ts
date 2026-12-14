import { useCallback } from 'react'
import { useAppStore } from '@/store/index'
import {
  DEFAULT_FILE_EXPLORER_SORT,
  defaultDirectionForSortKey,
  type FileExplorerSort,
  type FileExplorerSortKey
} from '../../file-explorer-sort'

export function useFileExplorerSort(activeWorktreeId: string | null): {
  sort: FileExplorerSort
  onSelectSortKey: (key: FileExplorerSortKey) => void
  onToggleSortDirection: () => void
} {
  const sort = useAppStore((s) =>
    activeWorktreeId
      ? (s.fileExplorerSortByWorktree[activeWorktreeId] ?? DEFAULT_FILE_EXPLORER_SORT)
      : DEFAULT_FILE_EXPLORER_SORT
  )
  const setFileExplorerSortForWorktree = useAppStore((s) => s.setFileExplorerSortForWorktree)

  const onSelectSortKey = useCallback(
    (key: FileExplorerSortKey) => {
      if (!activeWorktreeId || key === sort.key) {
        return
      }
      // Why the direction resets: time reads newest-first, name reads A→Z. A
      // direction the user set by hand survives until they change the key.
      setFileExplorerSortForWorktree(activeWorktreeId, {
        key,
        direction: defaultDirectionForSortKey(key)
      })
    },
    [activeWorktreeId, setFileExplorerSortForWorktree, sort.key]
  )

  const onToggleSortDirection = useCallback(() => {
    if (!activeWorktreeId) {
      return
    }
    setFileExplorerSortForWorktree(activeWorktreeId, {
      key: sort.key,
      direction: sort.direction === 'asc' ? 'desc' : 'asc'
    })
  }, [activeWorktreeId, setFileExplorerSortForWorktree, sort.direction, sort.key])

  return { sort, onSelectSortKey, onToggleSortDirection }
}
