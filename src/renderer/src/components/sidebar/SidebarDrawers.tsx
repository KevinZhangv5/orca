import React from 'react'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import WorkspaceKanbanDrawer from './workspace-board/surface/WorkspaceKanbanDrawer'

const AgentDashboardSidebarHost = lazyWithRetry(
  () => import('../dashboard/sidebar/AgentDashboardSidebarHost')
)

type SidebarDrawersProps = {
  setScoped: boolean
  sidebarOpen: boolean
  leftSidebarStyle: React.CSSProperties | undefined
  workspaceBoardOpen: boolean
  workspaceBoardRenderedOpen: boolean
  workspaceBoardDragPreviewOpen: boolean
  workspaceBoardMenuOpen: boolean
  statusBarVisible: boolean
  showAgentDashboard: boolean
  closeWorkspaceBoard: () => void
  onWorkspaceBoardOpenChange: (open: boolean) => void
  onWorkspaceBoardMenuOpenChange: (open: boolean) => void
}

export function SidebarDrawers({
  setScoped,
  sidebarOpen,
  leftSidebarStyle,
  workspaceBoardOpen,
  workspaceBoardRenderedOpen,
  workspaceBoardDragPreviewOpen,
  workspaceBoardMenuOpen,
  statusBarVisible,
  showAgentDashboard,
  closeWorkspaceBoard,
  onWorkspaceBoardOpenChange,
  onWorkspaceBoardMenuOpenChange
}: SidebarDrawersProps): React.JSX.Element {
  return (
    <>
      {!setScoped && sidebarOpen ? (
        <WorkspaceKanbanDrawer
          leftSidebarStyle={leftSidebarStyle}
          open={workspaceBoardRenderedOpen}
          statusBarVisible={statusBarVisible}
          dragPreview={workspaceBoardDragPreviewOpen}
          preserveOpenForMenu={workspaceBoardMenuOpen}
          onOpenChange={onWorkspaceBoardOpenChange}
          onMenuOpenChange={onWorkspaceBoardMenuOpenChange}
        />
      ) : null}
      {showAgentDashboard ? (
        <React.Suspense fallback={null}>
          <AgentDashboardSidebarHost
            sidebarOpen={sidebarOpen}
            workspaceBoardOpen={workspaceBoardOpen}
            closeWorkspaceBoard={closeWorkspaceBoard}
            leftSidebarStyle={leftSidebarStyle}
            statusBarVisible={statusBarVisible}
          />
        </React.Suspense>
      ) : null}
    </>
  )
}
