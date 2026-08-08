/**
 * `git check-ignore` dies with exit 128 on the first pathspec that sits beyond a
 * symlink, dropping the ignore state of every path queued behind it. The file
 * explorer hits this whenever a symlinked directory is expanded, so retry
 * without that subtree instead of failing the whole batch.
 */
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { parseGitCheckIgnorePaths } from './git-check-ignore-stdio'

const SYMLINK_PATHSPEC_PATTERN = /pathspec '(.+)' is beyond a symbolic link/

// Backstop for the degenerate case where each retry can only drop one path.
const SYMLINK_RETRY_LIMIT = 16

type GitCheckIgnoreExecError = Error & {
  code?: number | string
  stdout?: string
  stderr?: string
}

export function parseSymlinkPathspecFromGitStderr(stderr: string): string | null {
  return SYMLINK_PATHSPEC_PATTERN.exec(stderr)?.[1] ?? null
}

function toPosixPath(relativePath: string): string {
  return relativePath.replace(/\\/g, '/')
}

function isAtOrUnder(relativePath: string, prefix: string): boolean {
  const path = toPosixPath(relativePath)
  return path === prefix || path.startsWith(`${prefix}/`)
}

/**
 * Shallowest ancestor segment of `relativePath` that is a symlink, so one retry
 * can drop the entire symlinked subtree rather than one path per round trip.
 */
export async function findSymlinkedAncestorPrefix(
  worktreePath: string,
  relativePath: string
): Promise<string | null> {
  const segments = toPosixPath(relativePath).split('/').filter(Boolean)
  let prefix = ''
  // The last segment is the path itself; git only rejects paths *beyond* a link.
  for (const segment of segments.slice(0, -1)) {
    prefix = prefix ? `${prefix}/${segment}` : segment
    try {
      if ((await lstat(join(worktreePath, prefix))).isSymbolicLink()) {
        return prefix
      }
    } catch {
      return null
    }
  }
  return null
}

/**
 * Run one check-ignore batch, retrying without symlinked subtrees git refuses to
 * inspect. `run` receives the paths to feed stdin and returns raw stdout.
 */
export async function collectIgnoredPathsForChunk(
  worktreePath: string,
  chunk: string[],
  run: (paths: string[]) => Promise<string>
): Promise<string[]> {
  let remaining = chunk
  for (let attempt = 0; attempt <= SYMLINK_RETRY_LIMIT; attempt++) {
    if (remaining.length === 0) {
      return []
    }
    try {
      return parseGitCheckIgnorePaths(await run(remaining))
    } catch (error) {
      const execError = error as GitCheckIgnoreExecError
      // Exit 1 means "nothing matched", not a failure.
      if (execError.code === 1) {
        return parseGitCheckIgnorePaths(execError.stdout ?? '')
      }
      const offending = parseSymlinkPathspecFromGitStderr(execError.stderr ?? '')
      if (offending === null) {
        throw error
      }
      const prefix = toPosixPath(
        (await findSymlinkedAncestorPrefix(worktreePath, offending)) ?? offending
      )
      const next = remaining.filter((path) => !isAtOrUnder(path, prefix))
      if (next.length === remaining.length) {
        throw error
      }
      remaining = next
    }
  }
  throw new Error('git check-ignore kept rejecting pathspecs beyond symbolic links')
}
