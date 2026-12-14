import { useEffect, useLayoutEffect, useRef } from 'react'
import { getExplorerTreeView } from '@/store/slices/right-sidebar/right-sidebar-route'
import type React from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store/index'
import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import type { InlineInput } from '../mutations/file-explorer-inline-input-row'
import type { TreeNode } from '../tree/file-explorer-types'
import type { FileExplorerRowProjection } from '../tree/file-explorer-row-projection'
import { formatFileExplorerPathsForClipboard } from './file-explorer-selection'
import { openPathWithPreferredApplication } from '../../file-explorer-open-with-actions'
import type { LocalPathOpenOwner } from '@/lib/files/os-open/local-path-open-guard'
import {
  fileExplorerHasRedo,
  fileExplorerHasUndo,
  redoFileExplorer,
  undoFileExplorer
} from '../mutations/fileExplorerUndoRedo'
import {
  applyFileExplorerNavigation,
  type SelectionMode
} from './file-explorer-keyboard-navigation'
import { keybindingMatchesAction } from '../../../../../../shared/keybindings/matching'
import { translate } from '@/i18n/i18n'
import { isEditableTarget } from '@/lib/text-input/focus/editable-target'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import { tryHandleFileExplorerDotfilesShortcut } from './file-explorer-dotfiles-shortcut'
import {
  tryHandleFileExplorerFindShortcut,
  tryHandleFileExplorerSearchShortcut,
  type OpenExplorerSearchOptions
} from './file-explorer-search-shortcut'

export function shouldIgnoreFileExplorerKeyTarget(target: EventTarget | null): boolean {
  return (
    isEditableTarget(target) ||
    (target instanceof Element &&
      target.closest('[data-ignore-file-explorer-keys="true"]') !== null)
  )
}

/** Scope all explorer shortcuts to its focused container so editor/terminal input remains untouched. */
export function useFileExplorerKeys(opts: {
  containerRef: React.RefObject<HTMLDivElement | null>
  rowProjection: FileExplorerRowProjection
  expandedPaths: Set<string>
  canToggleDirectories: boolean
  inlineInput: InlineInput | null
  selectedPaths: Set<string>
  selectedNode: TreeNode | null
  activateNode: (node: TreeNode) => void
  moveSelection: (targetPath: string, mode: SelectionMode) => void
  toggleDir: (worktreeId: string, dirPath: string) => void
  startRename: (node: TreeNode) => void
  requestDelete: (node: TreeNode) => void
  requestDeleteAll: (nodes: TreeNode[]) => void
  scrollToIndex: (index: number) => void
  onOpenSearch?: (options?: OpenExplorerSearchOptions) => void
  activeWorktreeId: string | null
  pathOwner: LocalPathOpenOwner
}): void {
  const rightSidebarOpen = useAppStore((s) => s.rightSidebarOpen)
  const rightSidebarTab = useAppStore((s) => s.rightSidebarTab)
  const rightSidebarExplorerView = useAppStore(getExplorerTreeView)
  const keybindings = useAppStore((s) => s.keybindings)

  const optsRef = useRef(opts)
  useLayoutEffect(() => {
    optsRef.current = opts
  })

  useEffect(() => {
    // Use virtual-row data-index; inline rename has no TreeNode and falls back to the row above.
    const findFocusedIndex = (): number | null => {
      const el = document.activeElement as HTMLElement | null
      if (!el || !opts.containerRef.current?.contains(el)) {
        return null
      }
      const wrapper = el.closest<HTMLElement>('[data-index]')
      if (!wrapper) {
        return null
      }
      const raw = wrapper.dataset.index
      if (raw === undefined) {
        return null
      }
      const idx = Number(raw)
      if (optsRef.current.rowProjection.getRowAtIndex(idx) === null) {
        return idx > 0 ? idx - 1 : null
      }
      return idx
    }

    const focusInExplorer = (): boolean => {
      const el = document.activeElement
      if (!el || !opts.containerRef.current) {
        return false
      }
      if (opts.containerRef.current.contains(el)) {
        return true
      }
      // Fallback: Radix portaled nodes or timing quirks — shell is marked explicitly.
      return (
        el instanceof Element &&
        el.closest('[data-orca-explorer-shell]') === opts.containerRef.current
      )
    }

    const focusRowAtIndex = (index: number): void => {
      const wrapper = opts.containerRef.current?.querySelector<HTMLElement>(
        `[data-index="${index}"]`
      )
      const button = wrapper?.querySelector<HTMLButtonElement>('button')
      button?.focus()
    }

    const isDirExpanded = (path: string): boolean => optsRef.current.expandedPaths.has(path)

    const onKeyDown = (e: KeyboardEvent): void => {
      if (!rightSidebarOpen || rightSidebarTab !== 'explorer' || optsRef.current.inlineInput) {
        return
      }
      const platform = getShortcutPlatform()
      if (
        tryHandleFileExplorerFindShortcut({
          event: e,
          platform,
          keybindings,
          containerRef: opts.containerRef,
          onOpenSearch: optsRef.current.onOpenSearch
        })
      ) {
        return
      }
      if (rightSidebarExplorerView !== 'files' || shouldIgnoreFileExplorerKeyTarget(e.target)) {
        return
      }

      // Undo and dotfiles toggle own the whole shell, including Radix’s scrollbar sibling outside the viewport.
      if (!focusInExplorer()) {
        return
      }
      if (
        tryHandleFileExplorerDotfilesShortcut({
          event: e,
          platform,
          keybindings,
          activeWorktreeId: optsRef.current.activeWorktreeId,
          containerRef: opts.containerRef
        })
      ) {
        return
      }
      const wantUndo =
        keybindingMatchesAction('fileExplorer.undo', e, platform, keybindings) &&
        fileExplorerHasUndo()
      const wantRedo =
        keybindingMatchesAction('fileExplorer.redo', e, platform, keybindings) &&
        fileExplorerHasRedo()
      if (wantUndo || wantRedo) {
        e.preventDefault()
        const run = wantRedo ? redoFileExplorer() : undoFileExplorer()
        void run.catch((err: unknown) => {
          toast.error(
            readIpcErrorDetail(err) ??
              translate(
                'auto.components.right.sidebar.useFileExplorerKeys.8adb953095',
                'Operation failed'
              )
          )
        })
        return
      }

      if (
        applyFileExplorerNavigation(
          {
            rowProjection: optsRef.current.rowProjection,
            activeWorktreeId: optsRef.current.activeWorktreeId,
            selectedNode: optsRef.current.selectedNode,
            isExpanded: isDirExpanded,
            canToggleDirectories: optsRef.current.canToggleDirectories,
            findFocusedIndex,
            handlers: {
              moveSelection: optsRef.current.moveSelection,
              toggleDir: optsRef.current.toggleDir,
              scrollToIndex: optsRef.current.scrollToIndex,
              focusRowAtIndex
            }
          },
          e
        )
      ) {
        return
      }

      if (tryHandleFileExplorerSearchShortcut(e, optsRef.current.onOpenSearch)) {
        return
      }

      const inToolbar =
        document.activeElement instanceof Element &&
        document.activeElement.closest('[data-explorer-toolbar]') !== null
      const focused = findFocusedIndex()
      const node =
        (focused !== null ? optsRef.current.rowProjection.getRowAtIndex(focused) : null) ??
        optsRef.current.selectedNode
      if (!inToolbar && e.key === ' ' && !e.shiftKey && node) {
        e.preventDefault()
        optsRef.current.activateNode(node)
        return
      }

      // Rows listed through an outside folder link are browse-only; main refuses their writes.
      if (node && !node.outsideProject) {
        if (
          !inToolbar &&
          e.key === 'Enter' &&
          !e.metaKey &&
          !e.ctrlKey &&
          !e.altKey &&
          !e.shiftKey
        ) {
          e.preventDefault()
          optsRef.current.startRename(node)
          return
        }
      }

      const wantsDelete = keybindingMatchesAction('fileExplorer.delete', e, platform, keybindings)
      const wantsCopyRelativePath = keybindingMatchesAction(
        'fileExplorer.copyRelativePath',
        e,
        platform,
        keybindings
      )
      const wantsCopyPath = keybindingMatchesAction(
        'fileExplorer.copyPath',
        e,
        platform,
        keybindings
      )
      const wantsOpenWithSystemDefault = keybindingMatchesAction(
        'fileExplorer.openWithSystemDefault',
        e,
        platform,
        keybindings
      )
      if (!wantsDelete && !wantsCopyRelativePath && !wantsCopyPath && !wantsOpenWithSystemDefault) {
        return
      }

      // Act on the highlighted rows; the focused row can be one the user just deselected.
      const selectedNodes = optsRef.current.rowProjection.getRowsByPaths(
        optsRef.current.selectedPaths
      )
      const targetNodes = selectedNodes.length > 0 ? selectedNodes : node ? [node] : []
      if (wantsDelete) {
        const deletableNodes = targetNodes.filter((target) => !target.outsideProject)
        if (deletableNodes.length > 0) {
          e.preventDefault()
          optsRef.current.requestDeleteAll(deletableNodes)
        }
        return
      }
      if (targetNodes.length === 0) {
        return
      }
      // ⌘O (Mac) / Ctrl+O — the type's pinned app, else the OS file association.
      // Why: single target only; a multi-select would launch one app per file.
      if (wantsOpenWithSystemDefault) {
        e.preventDefault()
        void openPathWithPreferredApplication(
          (node ?? targetNodes[0]).path,
          undefined,
          optsRef.current.pathOwner
        )
        return
      }
      // ⌥⇧⌘C (Mac) / Ctrl+Shift+Alt+C (Win) — Copy Relative Path
      if (wantsCopyRelativePath) {
        e.preventDefault()
        window.api.ui.writeClipboardText(
          formatFileExplorerPathsForClipboard(targetNodes, 'relative', optsRef.current.pathOwner)
        )
        return
      }
      if (wantsCopyPath) {
        e.preventDefault()
        window.api.ui.writeClipboardText(
          formatFileExplorerPathsForClipboard(targetNodes, 'absolute', optsRef.current.pathOwner)
        )
      }
    }

    addAppKeyListener('keydown', onKeyDown)
    return () => removeAppKeyListener('keydown', onKeyDown)
  }, [keybindings, rightSidebarExplorerView, rightSidebarOpen, rightSidebarTab, opts.containerRef])
}
