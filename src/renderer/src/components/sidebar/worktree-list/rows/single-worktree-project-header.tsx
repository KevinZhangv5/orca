import type React from 'react'
import { getWorktreeHostIdentity } from '../../../../../../shared/worktree/host-qualified-identity'
import { isActiveSidebarWorkspace } from '../../../../../../shared/sidebar-list/selection/active-workspace'
import { getWorktreeExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { activateWorktreeFromSidebar } from '@/lib/workspace/activation/sidebar-worktree-activation'
import { getDeleteStateForWorktreeHost } from '../../workspace-actions/deletion/worktree-delete-state-host-match'
import type { WorktreeItemRow } from '../listing/renderable-rows'
import type { WorktreeItemRowContext } from './item-row'
import { getWorktreeOptionId } from './option-dom'
import { useAppStore } from '@/store'
import { getWorktreeCardDetails } from '../../../../../../shared/worktree/row-display/card-properties'
import WorktreeCardAgents from '../../workspace-card/activity/WorktreeCardAgents'

export function SingleWorktreeProjectAgents({ worktreeId }: { worktreeId: string }) {
  const inlineAgents = useAppStore(
    (state) =>
      getWorktreeCardDetails(state.worktreeCardProperties, {
        compactWorktreeCards: state.settings?.compactWorktreeCards === true,
        newCardStyle: state.settings?.experimentalNewWorktreeCardStyle === true
      }).inlineAgents
  )
  return inlineAgents ? <WorktreeCardAgents worktreeId={worktreeId} className="pl-6 pr-2" /> : null
}

export function getSingleWorktreeProjectHeader(
  single: WorktreeItemRow,
  context: WorktreeItemRowContext
) {
  const { worktree, repo, rowKey, sectionKey } = single
  const identity = getWorktreeHostIdentity(worktree)
  const active = isActiveSidebarWorkspace(worktree, {
    worktreeId: context.activeWorktreeId,
    hostId: context.activeWorkspaceExecutionHostId
  })
  const selected = context.selectedWorktreeIds.has(identity)
  return {
    className:
      'rounded-md border border-transparent worktree-sidebar-card-hover focus-visible:ring-1 focus-visible:ring-ring',
    attributes: {
      id: getWorktreeOptionId(rowKey),
      role: 'option',
      'aria-selected': selected,
      'aria-current': active ? 'page' : undefined,
      'data-worktree-id': worktree.id,
      'data-worktree-host-identity': identity,
      'data-worktree-row-key': rowKey,
      'data-worktree-section-key': sectionKey,
      'data-worktree-card-surface': 'true',
      'data-worktree-card-selected': selected || undefined,
      'data-worktree-card-active': active ? context.getActiveSurfaceVariant(single) : undefined,
      onClickCapture: context.onRowClickCapture
    } as const,
    select: (event: React.MouseEvent<HTMLElement>) => context.onSelectionGesture(event, worktree),
    activate: () => {
      if (
        getDeleteStateForWorktreeHost(worktree, useAppStore.getState().deleteStateByWorktreeId)
          ?.isDeleting
      ) {
        return
      }
      context.onWorktreeCardClick?.()
      context.onImmediateActivate(worktree.id, rowKey)
      void activateWorktreeFromSidebar(worktree.id, getWorktreeExecutionHostId(worktree, repo))
    }
  }
}
