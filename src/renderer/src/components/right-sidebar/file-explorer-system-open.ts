import { toast } from 'sonner'
import { basename } from '@/lib/path'
import {
  getLocalPathOpenOwnerHostId,
  isLocalPathOpenBlocked,
  showLocalPathOpenBlockedToast,
  type LocalPathOpenOwner
} from '@/lib/files/os-open/local-path-open-guard'
import { getResolvedExecutionHostIdForWorktree } from '@/lib/workspace/ownership/resolved-worktree-execution-host'
import type { WorktreeRuntimeOwnerState } from '@/lib/workspace/ownership/worktree-runtime-owner-state'
import { parseRoutableExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'

/** Narrow store slice needed to tell whether explorer paths live on this machine. */
export type FileExplorerLocalOpenState = WorktreeRuntimeOwnerState & {
  activeWorktreeId: string | null
}

export function resolveActiveWorkspaceConnectionId(
  state: FileExplorerLocalOpenState
): string | null {
  const owner = resolveActiveWorkspacePathOwner(state)
  const host = parseRoutableExecutionHostId(getLocalPathOpenOwnerHostId(owner))
  return host?.kind === 'ssh' ? host.targetId : null
}

export function resolveActiveWorkspacePathOwner(
  state: FileExplorerLocalOpenState
): LocalPathOpenOwner {
  return getResolvedExecutionHostIdForWorktree(state, state.activeWorktreeId) ?? 'unresolved'
}

export function isFileExplorerLocalOpenBlocked(state: FileExplorerLocalOpenState): boolean {
  return isLocalPathOpenBlocked(resolveActiveWorkspacePathOwner(state))
}

/**
 * Hands the path to the OS file association — editor, browser, image viewer.
 * Distinct from reveal, which only selects the entry in the file manager.
 */
export async function openFileExplorerPathWithSystemDefault(
  path: string,
  owner: LocalPathOpenOwner = resolveActiveWorkspacePathOwner(useAppStore.getState())
): Promise<void> {
  const ownerHostId = getLocalPathOpenOwnerHostId(owner)
  if (isLocalPathOpenBlocked(owner) || ownerHostId === 'unresolved') {
    showLocalPathOpenBlockedToast()
    return
  }
  const opened = await window.api.shell.openFilePath(path, ownerHostId)
  if (!opened) {
    toast.error(
      translate(
        'components.right.sidebar.fileExplorerSystemOpen.failed',
        "Couldn't open '{{name}}' with the system default app.",
        { name: basename(path) }
      )
    )
  }
}
