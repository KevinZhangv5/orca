import type { Dispatch, SetStateAction } from 'react'
import type { UserOpenedPathStat } from '@/lib/user-opened-local-path'
import type { ExecutionHostId } from '../../../../shared/execution-host'
import type { DirEntryCursor } from '../../../../shared/file-dir-page'

export type FileExplorerOperationOwner =
  | { kind: 'local' }
  | { kind: 'ssh'; connectionId: string }
  | { kind: 'runtime'; environmentId: string; executionHostId: ExecutionHostId }
  | { kind: 'unresolved' }

export type TreeNode = {
  name: string
  path: string
  relativePath: string
  isDirectory: boolean
  isSymlink?: boolean
  /** Inferred from an opened link, not the parent's latest host listing. */
  isDirectoryFromOpenedLink?: boolean
  depth: number
  /** Carried from the listing so switching sort order is a pure in-memory resort, never a re-read. */
  mtimeMs?: number
  birthtimeMs?: number
  /** Host snapshot that produced this node. Destructive actions fail closed without it. */
  operationOwner?: FileExplorerOperationOwner
}

/** Keep loading outside dirCache to avoid rebuilding the tree; see file-explorer-dir-load-state.ts. */
/** The host's last listed entry of a partly listed folder; the next page starts after it. */
export type FileExplorerDirMore = { after: DirEntryCursor }

export type DirCache = {
  error?: string
  children: TreeNode[]
  operationOwner?: FileExplorerOperationOwner
  /** Present while the host holds entries not yet listed here. */
  more?: FileExplorerDirMore
  /** Listed in pages because it is too big for one remote reply; a refresh pages straight away. */
  paged?: true
}

/** Retry covered dir reads after supersession, but not unreadable roots, which would add one dead transport timeout per dir. */
export type FileExplorerTreeRefreshOutcome = 'refreshed' | 'superseded' | 'root-unreadable'

export type FileExplorerLoadDir = (
  dirPath: string,
  depth: number,
  options?: {
    force?: boolean
    failOnError?: boolean
    wakeWslDistro?: boolean
    onError?: (error: unknown) => void
  }
) => Promise<boolean>

export type FileExplorerTree = {
  dirCache: Record<string, DirCache>
  setDirCache: Dispatch<SetStateAction<Record<string, DirCache>>>
  /** Workspace whose committed root listing owns the rendered cache. */
  sourceWorkspaceId: string | null
  /** Dirs with a read in flight — kept out of dirCache so the row projection does not rebuild. */
  loadingDirPaths: ReadonlySet<string>
  rootCache: DirCache | undefined
  rootError: string | null
  loadDir: FileExplorerLoadDir
  statPath: (path: string) => Promise<UserOpenedPathStat>
  markPathAsDirectory: (path: string) => void
  refreshTree: () => Promise<FileExplorerTreeRefreshOutcome>
  /** `wakeWslDistro` only for a user act: it may start a stopped WSL distro. */
  refreshDir: (dirPath: string, options?: { wakeWslDistro?: boolean }) => Promise<void>
  /** Reads the next page of a folder a remote server listed only in part. */
  loadMoreDir: (dirPath: string) => Promise<void>
  /** True while a dir's cached listing predates the last full refresh that skipped it. */
  isDirStale: (dirPath: string) => boolean
  resetAndLoad: (options?: { wakeWslDistro?: boolean }) => void
}
