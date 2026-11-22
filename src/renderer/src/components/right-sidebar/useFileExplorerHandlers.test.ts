import { describe, expect, it, vi } from 'vitest'

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: toastError } }))
import { useAppStore } from '@/store'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type { TreeNode } from './file-explorer/tree/file-explorer-types'
import { activateFileExplorerNode } from './file-explorer/mutations/useFileExplorerHandlers'

describe('activateFileExplorerNode', () => {
  const directoryNode: TreeNode = {
    name: 'src',
    path: '/repo/src',
    relativePath: 'src',
    isDirectory: true,
    depth: 0
  }
  const symlinkNode: TreeNode = {
    name: 'linked-docs',
    path: '/repo/linked-docs',
    relativePath: 'linked-docs',
    isDirectory: false,
    isSymlink: true,
    depth: 0,
    operationOwner: {
      kind: 'runtime',
      environmentId: 'runtime-env-1',
      executionHostId: 'runtime:runtime-env-1'
    }
  }

  it('selects filtered folders without mutating persisted expansion', async () => {
    const toggleDir = vi.fn()
    const setSelectedPath = vi.fn()

    await activateFileExplorerNode({
      node: directoryNode,
      activeWorktreeId: 'wt-1',
      openFile: vi.fn(),
      toggleDir,
      canToggleDirectories: false,
      loadDir: vi.fn(),
      statPath: vi.fn(),
      markPathAsDirectory: vi.fn(),
      setSelectedPath
    })

    expect(setSelectedPath).toHaveBeenCalledWith('/repo/src')
    expect(toggleDir).not.toHaveBeenCalled()
  })

  it('expands a symlink only after explicit activation proves it is a directory', async () => {
    const loadDir = vi.fn().mockResolvedValue(true)
    const markPathAsDirectory = vi.fn()
    const toggleDir = vi.fn()
    const openFile = vi.fn()

    await activateFileExplorerNode({
      node: symlinkNode,
      activeWorktreeId: 'wt-1',
      openFile,
      toggleDir,
      loadDir,
      statPath: vi.fn().mockResolvedValue({ isDirectory: true }),
      markPathAsDirectory,
      setSelectedPath: vi.fn()
    })

    expect(loadDir).toHaveBeenCalledTimes(1)
    expect(loadDir).toHaveBeenCalledWith('/repo/linked-docs', 0, {
      force: true,
      failOnError: true,
      wakeWslDistro: true,
      onError: expect.any(Function)
    })
    expect(markPathAsDirectory).toHaveBeenCalledWith('/repo/linked-docs')
    expect(toggleDir).toHaveBeenCalledWith('wt-1', '/repo/linked-docs')
    expect(openFile).not.toHaveBeenCalled()
  })

  it('expands a folder link that leads out of the project', async () => {
    const loadDir = vi.fn().mockResolvedValue(true)
    const openFile = vi.fn()
    const markPathAsDirectory = vi.fn()
    const toggleDir = vi.fn()

    await activateFileExplorerNode({
      node: { ...symlinkNode, operationOwner: { kind: 'local' } },
      activeWorktreeId: 'wt-1',
      openFile,
      toggleDir,
      loadDir,
      statPath: vi.fn().mockResolvedValue({ isDirectory: true, escapesWorktree: true }),
      markPathAsDirectory,
      setSelectedPath: vi.fn()
    })

    expect(loadDir).toHaveBeenCalledWith('/repo/linked-docs', 0, {
      force: true,
      failOnError: true,
      wakeWslDistro: true,
      onError: expect.any(Function)
    })
    expect(markPathAsDirectory).toHaveBeenCalledWith('/repo/linked-docs')
    expect(toggleDir).toHaveBeenCalledWith('wt-1', '/repo/linked-docs')
    expect(openFile).not.toHaveBeenCalled()
  })

  it('shows the actual error from a host that refuses to expand a link', async () => {
    toastError.mockClear()
    const toggleDir = vi.fn()

    await activateFileExplorerNode({
      node: symlinkNode,
      activeWorktreeId: 'wt-1',
      openFile: vi.fn(),
      toggleDir,
      loadDir: async (_path, _depth, options) => {
        options?.onError?.(new Error('Remote file access refused'))
        return false
      },
      statPath: vi.fn().mockResolvedValue({ isDirectory: true }),
      markPathAsDirectory: vi.fn(),
      setSelectedPath: vi.fn()
    })

    expect(toastError).toHaveBeenCalledWith('Remote file access refused')
    expect(toggleDir).not.toHaveBeenCalled()
  })

  it.each([true, false])(
    'opens an outside file reached via a link (leaf is a symlink: %s)',
    async (isSymlink) => {
      const openFile = vi.fn()
      useAppStore.setState({
        worktreesByRepo: {
          'repo-1': [makeWorktree({ id: 'wt-1', repoId: 'repo-1', path: '/repo', hostId: 'local' })]
        }
      })

      await activateFileExplorerNode({
        node: { ...symlinkNode, isSymlink, operationOwner: { kind: 'local' } },
        activeWorktreeId: 'wt-1',
        runtimeEnvironmentId: null,
        isInLinkedDirectory: () => !isSymlink,
        openFile,
        toggleDir: vi.fn(),
        loadDir: vi.fn(),
        statPath: vi.fn().mockResolvedValue({ isDirectory: false, escapesWorktree: true }),
        markPathAsDirectory: vi.fn(),
        setSelectedPath: vi.fn()
      })

      // The absolute relativePath marks the tab as user-named, which survives a restart.
      expect(openFile).toHaveBeenCalledWith(
        expect.objectContaining({
          filePath: '/repo/linked-docs',
          relativePath: '/repo/linked-docs',
          worktreeId: 'wt-1'
        }),
        expect.anything()
      )
    }
  )

  it('opens a symlink as a file when target stat fails', async () => {
    const openFile = vi.fn()
    useAppStore.setState({
      worktreesByRepo: {
        'repo-1': [
          makeWorktree({
            id: 'wt-1',
            repoId: 'repo-1',
            path: '/repo',
            hostId: 'runtime:runtime-env-1'
          })
        ]
      }
    })

    await activateFileExplorerNode({
      node: symlinkNode,
      activeWorktreeId: 'wt-1',
      runtimeEnvironmentId: 'runtime-env-1',
      openFile,
      toggleDir: vi.fn(),
      loadDir: vi.fn(),
      statPath: vi.fn().mockRejectedValue(new Error('stat failed')),
      markPathAsDirectory: vi.fn(),
      setSelectedPath: vi.fn()
    })

    expect(openFile).toHaveBeenCalledWith(
      {
        filePath: '/repo/linked-docs',
        relativePath: 'linked-docs',
        worktreeId: 'wt-1',
        runtimeEnvironmentId: 'runtime-env-1',
        followWorkspaceSymlinks: true,
        language: expect.any(String),
        mode: 'edit'
      },
      { preview: true, focusEditor: true, suppressActiveRuntimeFallback: false }
    )
  })

  it.each(['README.md', 'report.html', 'REPORT.HTM'])(
    'opens %s in the editor without runtime fallback when no runtime owner is set',
    async (name) => {
      const fileNode: TreeNode = {
        name,
        path: `/repo/${name}`,
        relativePath: name,
        isDirectory: false,
        depth: 0,
        operationOwner: { kind: 'local' }
      }
      const openFile = vi.fn()
      useAppStore.setState({
        worktreesByRepo: {
          'repo-1': [makeWorktree({ id: 'wt-1', repoId: 'repo-1', path: '/repo', hostId: 'local' })]
        }
      })

      await activateFileExplorerNode({
        node: fileNode,
        activeWorktreeId: 'wt-1',
        runtimeEnvironmentId: null,
        openFile,
        toggleDir: vi.fn(),
        loadDir: vi.fn(),
        statPath: vi.fn(),
        markPathAsDirectory: vi.fn(),
        setSelectedPath: vi.fn()
      })

      expect(openFile).toHaveBeenCalledWith(
        expect.objectContaining({
          filePath: `/repo/${name}`,
          runtimeEnvironmentId: undefined
        }),
        { preview: true, focusEditor: true, suppressActiveRuntimeFallback: true }
      )
    }
  )
})
