import { mkdtemp, mkdir, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  collectIgnoredPathsForChunk,
  findSymlinkedAncestorPrefix,
  parseSymlinkPathspecFromGitStderr
} from './git-check-ignore-symlink-pathspec'

const SYMLINK_STDERR = "fatal: pathspec 'link-inside/inner.md' is beyond a symbolic link\n"

async function makeWorktreeWithSymlink(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'orca-check-ignore-'))
  await mkdir(join(root, 'target'))
  await writeFile(join(root, 'target', 'inner.md'), 'inner')
  await mkdir(join(root, 'src'))
  await writeFile(join(root, 'src', 'index.ts'), 'x')
  await symlink(join(root, 'target'), join(root, 'link-inside'))
  return root
}

function symlinkPathspecError(): Error {
  return Object.assign(new Error('Command failed: git check-ignore'), {
    code: 128,
    stdout: '',
    stderr: SYMLINK_STDERR
  })
}

describe('parseSymlinkPathspecFromGitStderr', () => {
  it('extracts the rejected pathspec', () => {
    expect(parseSymlinkPathspecFromGitStderr(SYMLINK_STDERR)).toBe('link-inside/inner.md')
  })

  it('ignores unrelated git failures', () => {
    expect(parseSymlinkPathspecFromGitStderr('fatal: not a git repository\n')).toBeNull()
  })
})

describe('findSymlinkedAncestorPrefix', () => {
  let root: string | null = null

  afterEach(() => {
    root = null
  })

  it('returns the symlinked directory segment', async () => {
    root = await makeWorktreeWithSymlink()
    await expect(findSymlinkedAncestorPrefix(root, 'link-inside/inner.md')).resolves.toBe(
      'link-inside'
    )
  })

  it('returns null for a path with no symlinked ancestor', async () => {
    root = await makeWorktreeWithSymlink()
    await expect(findSymlinkedAncestorPrefix(root, 'src/index.ts')).resolves.toBeNull()
  })
})

describe('collectIgnoredPathsForChunk', () => {
  it('retries without the symlinked subtree so sibling paths keep their ignore state', async () => {
    const root = await makeWorktreeWithSymlink()
    const run = vi
      .fn<(paths: string[]) => Promise<string>>()
      .mockRejectedValueOnce(symlinkPathspecError())
      .mockResolvedValueOnce('dist/bundle.js\0')

    await expect(
      collectIgnoredPathsForChunk(
        root,
        ['dist/bundle.js', 'link-inside/inner.md', 'link-inside/nested/other.md', 'src/index.ts'],
        run
      )
    ).resolves.toEqual(['dist/bundle.js'])

    expect(run).toHaveBeenNthCalledWith(2, ['dist/bundle.js', 'src/index.ts'])
  })

  it('drops only the rejected path when no symlinked ancestor is found', async () => {
    const root = await makeWorktreeWithSymlink()
    const run = vi
      .fn<(paths: string[]) => Promise<string>>()
      .mockRejectedValueOnce(symlinkPathspecError())
      .mockResolvedValueOnce('')

    await expect(
      collectIgnoredPathsForChunk(
        join(root, 'missing'),
        ['link-inside/inner.md', 'src/index.ts'],
        run
      )
    ).resolves.toEqual([])

    expect(run).toHaveBeenNthCalledWith(2, ['src/index.ts'])
  })

  it('treats exit code 1 as no ignored paths', async () => {
    const run = vi
      .fn<(paths: string[]) => Promise<string>>()
      .mockRejectedValue(Object.assign(new Error('no matches'), { code: 1, stdout: '' }))

    await expect(collectIgnoredPathsForChunk('/repo', ['src/index.ts'], run)).resolves.toEqual([])
  })

  it('rethrows failures that are not symlink pathspec rejections', async () => {
    const run = vi
      .fn<(paths: string[]) => Promise<string>>()
      .mockRejectedValue(
        Object.assign(new Error('boom'), { code: 128, stderr: 'fatal: not a git repository\n' })
      )

    await expect(collectIgnoredPathsForChunk('/repo', ['src/index.ts'], run)).rejects.toThrow(
      'boom'
    )
  })
})
