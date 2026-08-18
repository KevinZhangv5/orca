// The File Explorer's user-selectable ordering. Directories stay ahead of files
// in every mode (Finder / VS Code do the same), so only the within-group
// comparison changes.

import { compareFileNames } from '../../../../shared/file-name-sort'

export type FileExplorerSortKey = 'name' | 'modified' | 'created'
export type FileExplorerSortDirection = 'asc' | 'desc'

export type FileExplorerSort = {
  key: FileExplorerSortKey
  direction: FileExplorerSortDirection
}

export const DEFAULT_FILE_EXPLORER_SORT: FileExplorerSort = { key: 'name', direction: 'asc' }

/** Time sorts read newest-first by default; name reads A→Z. Applied when the key
 *  changes, so a direction the user picked by hand is never overwritten. */
export function defaultDirectionForSortKey(key: FileExplorerSortKey): FileExplorerSortDirection {
  return key === 'name' ? 'asc' : 'desc'
}

export function isFileExplorerSortKey(value: unknown): value is FileExplorerSortKey {
  return value === 'name' || value === 'modified' || value === 'created'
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

function timestampFor(entry: FileExplorerSortableEntry, key: FileExplorerSortKey): number | null {
  const value = key === 'created' ? entry.birthtimeMs : entry.mtimeMs
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** Compares two entries already known to be in the same directory/file group.
 *  Entries missing the requested timestamp sink below the ones that have it —
 *  an older remote host sends none, which degrades the whole listing to name order. */
export function compareFileExplorerEntries(
  a: FileExplorerSortableEntry,
  b: FileExplorerSortableEntry,
  sort: FileExplorerSort
): number {
  if (a.isDirectory !== b.isDirectory) {
    return a.isDirectory ? -1 : 1
  }
  const byName = compareFileNames(a.name, b.name)
  if (sort.key === 'name') {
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
