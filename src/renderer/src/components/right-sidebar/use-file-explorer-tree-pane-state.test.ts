// @vitest-environment happy-dom

// Keep the tree stat callback connected to the explorer activation handlers.

import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { useFileExplorerSelection } from './file-explorer/selection/useFileExplorerSelection'
import type { useFileExplorerTree } from './file-explorer/tree/useFileExplorerTree'
import { createFileExplorerRowProjection } from './file-explorer/tree/file-explorer-row-projection'
import { useFileExplorerTreePaneState } from './file-explorer/tree/use-file-explorer-tree-pane-state'

const useFileExplorerHandlersMock = vi.hoisted(() =>
  // Param typed so `mock.calls[0]` keeps the tuple shape the assertion reads.
  vi.fn((_props: { statPath?: unknown }) => ({
    handleClick: vi.fn(),
    handleDoubleClick: vi.fn(),
    handleWheelCapture: vi.fn(),
    cancelPendingDirToggle: vi.fn()
  }))
)

// Mock target: the assertion below inspects exactly what this receives.
vi.mock('./file-explorer/mutations/useFileExplorerHandlers', () => ({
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

vi.mock('@/lib/workspace/ownership/worktree-runtime-owner', () => ({
  runtimeEnvironmentIdOrLocalUnlessTwin: () => null
}))

vi.mock('@/lib/browser/documents/file-preview', () => ({
  useWorkspaceFileBrowserActionPredicate: () => vi.fn()
}))

vi.mock('./file-explorer/mutations/useFileDeletion', () => ({
  useFileDeletion: () => ({ requestDelete: vi.fn(), requestDeleteAll: vi.fn() })
}))

vi.mock('./file-explorer/mutations/useFileExplorerDragDrop', () => ({
  useFileExplorerDragDrop: () => ({
    dragSourcePath: null,
    isNativeDragOver: false,
    clearNativeDragState: vi.fn()
  })
}))

vi.mock('./file-explorer/mutations/useFileExplorerImport', () => ({
  useFileExplorerImport: vi.fn()
}))

vi.mock('./file-explorer/mutations/useFileExplorerInlineInput', () => ({
  useFileExplorerInlineInput: () => ({
    inlineInput: null,
    startRename: vi.fn(),
    inlineInputIndex: -1
  })
}))

vi.mock('./file-explorer/mutations/use-file-explorer-node-commands', () => ({
  useFileExplorerNodeCommands: vi.fn(() => ({}))
}))

vi.mock('./file-explorer/selection/use-file-explorer-row-scrolling', () => ({
  useFileExplorerRowScrolling: () => ({
    explorerShellRef: { current: null },
    virtualizer: { range: null },
    scrollToIndex: vi.fn()
  })
}))

vi.mock('./file-explorer/tree/use-file-explorer-tree-load-effects', () => ({
  useFileExplorerTreeLoadEffects: vi.fn()
}))

vi.mock('./file-explorer/watching/useFileExplorerWatch', () => ({
  useFileExplorerWatch: vi.fn()
}))

function buildFakeTree(
  statPath: ReturnType<typeof useFileExplorerTree>['statPath']
): ReturnType<typeof useFileExplorerTree> {
  return {
    dirCache: {},
    sourceWorkspaceId: null,
    setDirCache: vi.fn(),
    rootCache: undefined,
    rootError: null,
    loadingDirPaths: new Set(),
    loadMoreDir: vi.fn(),
    loadDir: vi.fn(),
    statPath,
    markPathAsDirectory: vi.fn(),
    refreshTree: vi.fn(),
    refreshDir: vi.fn(),
    isDirStale: vi.fn(() => false),
    resetAndLoad: vi.fn()
  }
}

function buildFakeSelection(): ReturnType<typeof useFileExplorerSelection> {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture supplies only the interface members exercised by this test.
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
  it('passes the tree statPath through to useFileExplorerHandlers by identity', () => {
    const statPathSpy = vi.fn(async () => ({ isDirectory: true, escapesWorktree: false }))
    const tree = buildFakeTree(statPathSpy)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture replaces only the browser API members exercised by this test.
    ;(window as unknown as { api: { fs: { authorizeExternalPath: () => Promise<void> } } }).api = {
      fs: { authorizeExternalPath: vi.fn() }
    }

    renderHook(() =>
      useFileExplorerTreePaneState({
        activeWorktreeId: 'wt-1',
        activeRepo: null,
        worktreePath: '/repo',
        visibleFilesWorktreePath: '/repo',
        displayRootPath: '/repo',
        pathOwner: 'local',
        effectiveExpanded: new Set(),
        expanded: new Set(),
        activeFileId: null,
        openFiles: [],
        hasNameFilter: false,
        hasNameFilterQuery: false,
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
    expect(receivedProps.statPath).toBe(statPathSpy)
  })
})
