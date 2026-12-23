import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useLatchedOpen } from '@/app-shell/root-surfaces/use-latched-open'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { openTabBarEntry } from '@/components/tab-bar/create-entry/tab-create-entry-action'
import type { TabCreateEntryArgs } from '@/components/tab-bar/create-entry/tab-create-entry-action'
import {
  LazyTabBarNewTabMenuContent,
  warmTabBarNewTabMenu
} from '@/components/tab-bar/create-menu/tab-bar-new-tab-menu-preload'
import {
  useTabBarCreateMenuShell,
  type TabBarCreateMenuShell
} from '@/components/tab-bar/create-menu/use-tab-bar-create-menu-shell'
import { useTabBarRuntimeModel } from '@/components/tab-bar/model/use-tab-bar-runtime-model'
import type { TabBarProps } from '@/components/tab-bar/tab-bar-props'
import { openMobileEmulatorTab } from '@/lib/simulator/launch/open-mobile-emulator-tab'
import {
  ensureSimulatorTab,
  getSimulatorTabForWorktree
} from '@/lib/simulator/tabs/ensure-simulator-tab'
import { activateWorktreeFromSidebar } from '@/lib/workspace/activation/sidebar-worktree-activation'
import { appStoreActions } from '@/store/actions'
import { useAppStore } from '@/store/index'
import { openNewTerminalTabInWorkspace } from '@/store/terminals/tabs/creation/terminal-active-workspace-creation'
import { getWorktreeExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import { resolveRepoHeaderNewTabTargetWorktree } from './fork-repo-header-target-worktree'
import {
  handleRepoHeaderActionPointerDown,
  stopRepoHeaderKeyboardToggle,
  stopRepoHeaderMenuEvent
} from './header-event-guards'
import { REPO_HEADER_ACTION_BUTTON_CLASS } from './repo-header-action-button-class'

const noop = (): void => {}
const EMPTY_TABS: TabBarProps['tabs'] = []
const EMPTY_EXPANDED: TabBarProps['expandedPaneByTabId'] = {}

function reportActionError(error: unknown): void {
  toast.error(error instanceof Error ? error.message : String(error))
}

function ForkRepoHeaderNewTabMenuHost({
  repo,
  worktreeId,
  open,
  onOpenChange
}: {
  repo: Repo
  worktreeId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  const worktree = useAppStore((s) =>
    s.worktreesByRepo[repo.id]?.find((entry) => entry.id === worktreeId)
  )
  const executionHostId = worktree ? getWorktreeExecutionHostId(worktree, repo) : undefined
  const runtime = useTabBarRuntimeModel({ worktreeId })
  const createMenu = useTabBarCreateMenuShell()
  const resolvedGroupId = runtime.resolvedGroupId

  useEffect(() => {
    if (!open) {
      return
    }
    const dismiss = (): void => onOpenChange(false)
    window.addEventListener('blur', dismiss)
    return () => window.removeEventListener('blur', dismiss)
  }, [onOpenChange, open])

  const ensureTargetWorktreeActive = useCallback(async (): Promise<void> => {
    if (useAppStore.getState().activeWorktreeId !== worktreeId) {
      await activateWorktreeFromSidebar(worktreeId, executionHostId)
    }
  }, [executionHostId, worktreeId])

  const menuCreateMenu = useMemo<TabBarCreateMenuShell>(
    () => ({
      ...createMenu,
      newTabMenuOpen: open,
      setNewTabMenuOpen: onOpenChange
    }),
    [createMenu, onOpenChange, open]
  )

  const tabBarProps = useMemo<TabBarProps>(
    () => ({
      tabs: EMPTY_TABS,
      activeTabId: null,
      groupId: resolvedGroupId,
      worktreeId,
      expandedPaneByTabId: EMPTY_EXPANDED,
      showAgentLaunchItems: true,
      onActivate: noop,
      onClose: noop,
      onCloseOthers: noop,
      onCloseToRight: noop,
      onCloseToLeft: noop,
      onSetCustomTitle: noop,
      onSetTabColor: noop,
      onTogglePaneExpand: noop,
      onNewTerminalTab: () => {
        void (async () => {
          await ensureTargetWorktreeActive()
          await openNewTerminalTabInWorkspace(useAppStore.getState, worktreeId, resolvedGroupId)
        })().catch(reportActionError)
      },
      onNewTerminalWithShell: (shellOverride: string) => {
        void (async () => {
          await ensureTargetWorktreeActive()
          await openNewTerminalTabInWorkspace(useAppStore.getState, worktreeId, resolvedGroupId, {
            shell: shellOverride
          })
        })().catch(reportActionError)
      },
      onNewBrowserTab: () => {
        void (async () => {
          await ensureTargetWorktreeActive()
          await appStoreActions.openNewBrowserTabInActiveWorkspace(resolvedGroupId)
        })().catch(reportActionError)
      },
      onNewSimulatorTab: runtime.mobileEmulatorEnabled
        ? () => {
            void (async () => {
              await ensureTargetWorktreeActive()
              if (getSimulatorTabForWorktree(worktreeId)) {
                ensureSimulatorTab(worktreeId, { surfacePane: true })
                return
              }
              await openMobileEmulatorTab(worktreeId, {
                placement: 'rightSplit',
                targetGroupId: resolvedGroupId
              })
            })().catch(reportActionError)
          }
        : undefined,
      onNewFileTab: () => {
        void (async () => {
          await ensureTargetWorktreeActive()
          await appStoreActions.openNewMarkdownInActiveWorkspace(resolvedGroupId)
        })().catch(reportActionError)
      },
      onOpenEntry: async (args: TabCreateEntryArgs) => {
        await ensureTargetWorktreeActive()
        await openTabBarEntry(args)
      }
    }),
    [ensureTargetWorktreeActive, resolvedGroupId, runtime.mobileEmulatorEnabled, worktreeId]
  )

  return (
    <div
      onPointerDown={stopRepoHeaderMenuEvent}
      onMouseDown={stopRepoHeaderMenuEvent}
      onPointerUp={stopRepoHeaderMenuEvent}
      onMouseUp={stopRepoHeaderMenuEvent}
      onClick={stopRepoHeaderMenuEvent}
      onKeyDown={stopRepoHeaderMenuEvent}
    >
      <React.Suspense fallback={null}>
        <LazyTabBarNewTabMenuContent
          props={tabBarProps}
          runtime={runtime}
          createMenu={menuCreateMenu}
          activeUnifiedTabId={null}
          activeClientHostedBrowserRowId={null}
          bot={null}
          sharedBot={null}
          botGroup={null}
        />
      </React.Suspense>
    </div>
  )
}

export const ForkRepoHeaderNewTabButton = React.memo(function ForkRepoHeaderNewTabButton({
  repo,
  label,
  singleWorktreeId,
  fallback
}: {
  repo: Repo
  label: string
  singleWorktreeId?: string
  fallback: React.JSX.Element
}): React.JSX.Element {
  const t = useTranslate()
  useTranslation()
  const [open, setOpen] = useState(false)
  const hasOpened = useLatchedOpen(open)

  const targetWorktreeId = useAppStore(
    (s) =>
      resolveRepoHeaderNewTabTargetWorktree({
        repo,
        singleWorktreeId,
        activeWorktreeId: s.activeWorktreeId,
        worktreesByRepo: s.worktreesByRepo
      })?.worktreeId ?? null
  )

  const warmMenu = useCallback((): void => {
    if (!targetWorktreeId) {
      return
    }
    warmTabBarNewTabMenu({ worktreeId: targetWorktreeId, showAgentLaunchItems: true })
  }, [targetWorktreeId])

  if (!targetWorktreeId) {
    return fallback
  }

  return (
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className={REPO_HEADER_ACTION_BUTTON_CLASS}
              data-repo-header-action=""
              data-repo-header-new-tab-trigger=""
              aria-label={t('sidebar.repoHeader.newTabForRepo', 'New tab in {{value0}}', {
                value0: label
              })}
              onClick={(event) => event.stopPropagation()}
              onKeyDown={stopRepoHeaderKeyboardToggle}
              onPointerDown={handleRepoHeaderActionPointerDown}
              onPointerEnter={warmMenu}
              onFocus={warmMenu}
            >
              <Plus className="size-3" />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6}>
          {t('sidebar.repoHeader.newTab', 'New tab')}
        </TooltipContent>
      </Tooltip>
      {hasOpened ? (
        <ForkRepoHeaderNewTabMenuHost
          repo={repo}
          worktreeId={targetWorktreeId}
          open={open}
          onOpenChange={setOpen}
        />
      ) : null}
    </DropdownMenu>
  )
})
