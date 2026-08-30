// @vitest-environment happy-dom

/**
 * Regression guard for the glue layer between `useFileExplorerTree` and
 * `useFileExplorerHandlers`.
 *
 * Why this exists: upstream commit 98450718f7 ("split file explorer and
 * sidebar under the max-lines budget") extracted this hook out of
 * FileExplorer.tsx and, in the extraction, dropped the fork-local
 * `authorizeSymlinkTarget` wire — the value `tree` returns stopped being
 * passed into `useFileExplorerHandlers`. Nothing caught it:
 *   - TypeScript didn't, because the param is declared optional (`?:`), so
 *     omitting it type-checks fine.
 *   - The many unit tests up and down this chain didn't, because each one
 *     calls its own hook directly with an explicit argument — none of them
 *     exercise this assembly layer.
 * The failure mode is silent by construction: a symlinked folder outside
 * the workspace root just quietly refuses to open, no thrown error, no
 * type error. If this test starts looking like disproportionate weight
 * (a dozen dependencies mocked to check one prop makes it through), that
 * weight *is* the point — it is what it costs to catch a bug with these
 * symptoms. Don't delete it to make the file shorter; fix whatever
 * upstream refactor broke it next.
 */

import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { useFileExplorerSelection } from './useFileExplorerSelection'
import type { useFileExplorerTree } from './useFileExplorerTree'
import { createFileExplorerRowProjection } from './file-explorer-row-projection'
import { useFileExplorerTreePaneState } from './use-file-explorer-tree-pane-state'

const useFileExplorerHandlersMock = vi.hoisted(() =>
  // Param typed so `mock.calls[0]` keeps the tuple shape the assertion reads.
  vi.fn((_props: { authorizeSymlinkTarget?: unknown }) => ({
    handleClick: vi.fn(),
    handleDoubleClick: vi.fn(),
    handleWheelCapture: vi.fn(),
    cancelPendingDirToggle: vi.fn()
  }))
)

// Mock target: the assertion below inspects exactly what this receives.
vi.mock('./useFileExplorerHandlers', () => ({
  useFileExplorerHandlers: useFileExplorerHandlersMock
}))

// Everything below is scaffolding unrelated to the assertion — stubbed out
// so the pane-state hook can render without pulling in the real store,
// IPC bridge, or the rest of the explorer's effect stack.
vi.mock('@/store', () => {
  const state = {
    sshConnectionStates: new Map(),
    toggleDir: vi.fn(),
    openFile: vi.fn(),
    makePreviewFilePermanent: vi.fn(),
    gitStatusByWorktree: {},
    closeFile: vi.fn()
  }
  const useAppStore = (selector: (s: typeof state) => unknown): unknown => selector(state)
  return { useAppStore }
})

vi.mock('@/lib/worktree-runtime-owner', () => ({
  getRuntimeEnvironmentIdForWorktree: () => null
}))

vi.mock('@/lib/file-preview', () => ({
  useWorkspaceFileBrowserActionPredicate: () => vi.fn()
}))

vi.mock('./useFileDeletion', () => ({
  useFileDeletion: () => ({ requestDelete: vi.fn(), requestDeleteAll: vi.fn() })
}))

vi.mock('./useFileExplorerDragDrop', () => ({
  useFileExplorerDragDrop: () => ({
    dragSourcePath: null,
    isNativeDragOver: false,
    clearNativeDragState: vi.fn()
  })
}))

vi.mock('./useFileExplorerImport', () => ({
  useFileExplorerImport: vi.fn()
}))

vi.mock('./useFileExplorerInlineInput', () => ({
  useFileExplorerInlineInput: () => ({
    inlineInput: null,
    startRename: vi.fn(),
    inlineInputIndex: -1
  })
}))

vi.mock('./use-file-explorer-node-commands', () => ({
  useFileExplorerNodeCommands: vi.fn(() => ({}))
}))

vi.mock('./use-file-explorer-row-scrolling', () => ({
  useFileExplorerRowScrolling: () => ({
    explorerShellRef: { current: null },
    scrollToIndex: vi.fn()
  })
}))

vi.mock('./use-file-explorer-tree-load-effects', () => ({
  useFileExplorerTreeLoadEffects: vi.fn()
}))

vi.mock('./useFileExplorerWatch', () => ({
  useFileExplorerWatch: vi.fn()
}))

function buildFakeTree(
  authorizeSymlinkTarget: () => Promise<void>
): ReturnType<typeof useFileExplorerTree> {
  return {
    dirCache: {},
    setDirCache: vi.fn(),
    rootCache: undefined,
    rootError: null,
    loadDir: vi.fn(),
    statPath: vi.fn(),
    authorizeSymlinkTarget,
    markPathAsDirectory: vi.fn(),
    refreshTree: vi.fn(),
    refreshDir: vi.fn(),
    isDirStale: vi.fn(() => false),
    resetAndLoad: vi.fn()
  }
}

function buildFakeSelection(): ReturnType<typeof useFileExplorerSelection> {
  return {
    selectedPath: null,
    selectedPaths: new Set<string>(),
    setSingleSelectedPath: vi.fn(),
    setSelectedPaths: vi.fn(),
    resetSelection: vi.fn(),
    selectRowWithModifiers: vi.fn(),
    moveSelection: vi.fn()
  } as unknown as ReturnType<typeof useFileExplorerSelection>
}

describe('useFileExplorerTreePaneState glue', () => {
  it('passes the tree authorizeSymlinkTarget through to useFileExplorerHandlers by identity', () => {
    const authorizeSymlinkTargetSpy = vi.fn(async () => {})
    const tree = buildFakeTree(authorizeSymlinkTargetSpy)
    ;(window as unknown as { api: { fs: { authorizeExternalPath: () => Promise<void> } } }).api = {
      fs: { authorizeExternalPath: vi.fn() }
    }

    renderHook(() =>
      useFileExplorerTreePaneState({
        activeWorktreeId: 'wt-1',
        activeRepo: null,
        worktreePath: '/repo',
        visibleFilesWorktreePath: '/repo',
        expanded: new Set(),
        activeFileId: null,
        openFiles: [],
        hasNameFilter: false,
        setNameFilterQuery: vi.fn(),
        handleToggleNameFilterDir: vi.fn(),
        tree,
        selection: buildFakeSelection(),
        selectedNode: null,
        rowProjection: createFileExplorerRowProjection([]),
        rowExpandedPaths: new Set(),
        visibleRowCount: 0
      })
    )

    expect(useFileExplorerHandlersMock).toHaveBeenCalledTimes(1)
    const [receivedProps] = useFileExplorerHandlersMock.mock.calls[0]
    // Identity, not just presence — a caller could pass some other function
    // and still satisfy `toBeDefined()`.
    expect(receivedProps.authorizeSymlinkTarget).toBe(authorizeSymlinkTargetSpy)
  })
})
