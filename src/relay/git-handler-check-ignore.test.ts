import { mkdtemp, mkdir, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { GitExec } from './git-handler-ops'
import { checkIgnoredPathsOp } from './git-handler-check-ignore'
import { GIT_CHECK_IGNORE_TIMEOUT_MS } from '../shared/git-check-ignore-stdio'

describe('checkIgnoredPathsOp', () => {
  it('passes exact paths over one bounded NUL-delimited stdin invocation', async () => {
    const git = vi.fn<GitExec>().mockResolvedValue({
      stdout: 'dist/bundle.js\0line\nbreak.txt\0',
      stderr: ''
    })

    await expect(
      checkIgnoredPathsOp(git, {
        worktreePath: '/repo',
        paths: ['dist/bundle.js', 'line\nbreak.txt', 'src/index.ts']
      })
    ).resolves.toEqual(['dist/bundle.js', 'line\nbreak.txt'])

    expect(git).toHaveBeenCalledWith(
      ['-c', 'core.quotePath=false', 'check-ignore', '-z', '--stdin'],
      '/repo',
      {
        stdin: 'dist/bundle.js\0line\nbreak.txt\0src/index.ts\0',
        timeout: GIT_CHECK_IGNORE_TIMEOUT_MS
      }
    )
  })

  it('retries without the symlinked subtree git refuses to inspect', async () => {
    const repo = await mkdtemp(join(tmpdir(), 'orca-check-ignore-relay-'))
    await mkdir(join(repo, 'target'))
    await symlink(join(repo, 'target'), join(repo, 'link-inside'))
    await writeFile(join(repo, 'target', 'inner.md'), 'inner')
    const git = vi
      .fn<GitExec>()
      .mockRejectedValueOnce(
        Object.assign(new Error('Command failed'), {
          code: 128,
          stdout: '',
          stderr: "fatal: pathspec 'link-inside/inner.md' is beyond a symbolic link\n"
        })
      )
      .mockResolvedValueOnce({ stdout: 'dist/bundle.js\0', stderr: '' })

    await expect(
      checkIgnoredPathsOp(git, {
        worktreePath: repo,
        paths: ['dist/bundle.js', 'link-inside/inner.md', 'src/index.ts']
      })
    ).resolves.toEqual(['dist/bundle.js'])

    expect(git.mock.calls[1]?.[2]?.stdin).toBe('dist/bundle.js\0src/index.ts\0')
  })

  it('treats git exit code 1 as no ignored paths', async () => {
    const noMatches = Object.assign(new Error('no ignored paths'), {
      code: 1,
      stdout: ''
    })
    const git = vi.fn<GitExec>().mockRejectedValue(noMatches)

    await expect(
      checkIgnoredPathsOp(git, {
        worktreePath: '/repo',
        paths: ['src/index.ts']
      })
    ).resolves.toEqual([])
  })
})
