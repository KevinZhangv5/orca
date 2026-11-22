import { compareFileNames } from '../../../../shared/file-listing/file-name-sort'

export type FileExplorerSortKey = 'name' | 'name-mixed' | 'modified' | 'created'
export type FileExplorerSortDirection = 'asc' | 'desc'

export type FileExplorerSort = {
  key: FileExplorerSortKey
  direction: FileExplorerSortDirection
}

export const DEFAULT_FILE_EXPLORER_SORT: FileExplorerSort = { key: 'name', direction: 'asc' }

/** Time sorts read newest-first by default; name reads A→Z. Applied when the key
 *  changes, so a direction the user picked by hand is never overwritten. */
export function defaultDirectionForSortKey(key: FileExplorerSortKey): FileExplorerSortDirection {
  return isFileExplorerNameSortKey(key) ? 'asc' : 'desc'
}

export function isFileExplorerNameSortKey(key: unknown): key is 'name' | 'name-mixed' {
  return key === 'name' || key === 'name-mixed'
}

export function isFileExplorerSortKey(value: unknown): value is FileExplorerSortKey {
  return isFileExplorerNameSortKey(value) || value === 'modified' || value === 'created'
}

export function isFileExplorerSortDirection(value: unknown): value is FileExplorerSortDirection {
  return value === 'asc' || value === 'desc'
}

export type FileExplorerSortableEntry = {
  name: string
  isDirectory: boolean
  mtimeMs?: number
  birthtimeMs?: number
}

function timestampFor(
  entry: FileExplorerSortableEntry,
  key: 'modified' | 'created'
): number | null {
  const value = key === 'created' ? entry.birthtimeMs : entry.mtimeMs
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** Entries missing the requested timestamp sink below the ones that have it —
 *  an older remote host sends none, which degrades the whole listing to name order. */
export function compareFileExplorerEntries(
  a: FileExplorerSortableEntry,
  b: FileExplorerSortableEntry,
  sort: FileExplorerSort
): number {
  if (sort.key !== 'name-mixed' && a.isDirectory !== b.isDirectory) {
    return a.isDirectory ? -1 : 1
  }
  const byName = compareFileNames(a.name, b.name)
  if (isFileExplorerNameSortKey(sort.key)) {
    return sort.direction === 'desc' ? -byName : byName
  }
  const left = timestampFor(a, sort.key)
  const right = timestampFor(b, sort.key)
  if (left === null || right === null) {
    if (left !== right) {
      return left === null ? 1 : -1
    }
    // Why not flip with direction: name is the tiebreaker here, not the sort
    // subject — reversing it would shuffle same-timestamp files for no reason.
    return byName
  }
  if (left !== right) {
    return sort.direction === 'desc' ? right - left : left - right
  }
  return byName
}

export function sortFileExplorerEntries<T extends FileExplorerSortableEntry>(
  entries: readonly T[],
  sort: FileExplorerSort
): T[] {
  return Array.from(entries).sort((a, b) => compareFileExplorerEntries(a, b, sort))
}
