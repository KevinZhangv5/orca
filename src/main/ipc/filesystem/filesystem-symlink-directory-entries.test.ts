import { mkdtemp, mkdir, symlink, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { classifyFilesystemDirectoryEntries } from '../../filesystem/local-file-io/filesystem-symlink-directory-entries'

it('classifies folder links before activation and keeps broken links file-like', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-directory-links-'))
  try {
    await mkdir(join(root, 'inside'))
    const linkType = process.platform === 'win32' ? 'junction' : 'dir'
    await symlink(join(root, 'inside'), join(root, 'folder-link'), linkType)
    await symlink(join(root, 'missing'), join(root, 'broken-link'), linkType)
    await symlink(tmpdir(), join(root, 'external-link'), linkType)
    await symlink(join(root, 'loop-link'), join(root, 'loop-link'), linkType)
    const entries = await readdir(root, { withFileTypes: true })
    const followed = await classifyFilesystemDirectoryEntries(root, entries)
    expect(followed.find((entry) => entry.name === 'folder-link')).toMatchObject({
      isDirectory: true,
      isSymlink: true
    })
    expect(followed.find((entry) => entry.name === 'broken-link')).toMatchObject({
      isDirectory: false,
      isSymlink: true
    })
    expect(followed.find((entry) => entry.name === 'loop-link')).toMatchObject({
      isDirectory: false,
      isSymlink: true
    })
    expect(followed.find((entry) => entry.name === 'external-link')).toMatchObject({
      isDirectory: true,
      isSymlink: true
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
