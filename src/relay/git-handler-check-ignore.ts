import type { GitExec } from './git-handler-ops'
import { expandTilde } from './context'
import {
  encodeGitCheckIgnorePaths,
  GIT_CHECK_IGNORE_STDIN_ARGS,
  GIT_CHECK_IGNORE_TIMEOUT_MS,
  splitGitCheckIgnorePathsByStdinBytes
} from '../shared/git-check-ignore-stdio'
import { collectIgnoredPathsForChunk } from '../shared/git-check-ignore-symlink-pathspec'

export async function checkIgnoredPathsOp(
  git: GitExec,
  params: Record<string, unknown>
): Promise<string[]> {
  const worktreePath = params.worktreePath as string
  const paths = Array.isArray(params.paths)
    ? params.paths.filter((path): path is string => typeof path === 'string' && path.length > 0)
    : []
  const ignored: string[] = []
  for (const chunk of splitGitCheckIgnorePathsByStdinBytes(paths)) {
    ignored.push(
      ...(await collectIgnoredPathsForChunk(
        expandTilde(worktreePath),
        chunk,
        async (chunkPaths) => {
          const { stdout } = await git([...GIT_CHECK_IGNORE_STDIN_ARGS], worktreePath, {
            stdin: encodeGitCheckIgnorePaths(chunkPaths),
            timeout: GIT_CHECK_IGNORE_TIMEOUT_MS
          })
          return stdout
        }
      ))
    )
  }
  return ignored
}
