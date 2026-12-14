import React from 'react'
import {
  ArrowDownAZ,
  ArrowUpAZ,
  Ellipsis,
  ListCollapse,
  Loader2,
  RefreshCw,
  Search
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { WorktreeOpenInMenuItems } from '@/components/sidebar/workspace-actions/open/WorktreeOpenInMenu'
import { useTranslate } from '@/i18n/use-translate'
import { useOptionalShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { cn } from '@/lib/class-names'
import {
  isFileExplorerSortKey,
  type FileExplorerSort,
  type FileExplorerSortKey
} from '../../file-explorer-sort'

type FileExplorerToolbarProps = {
  repoName: string
  worktreePath: string
  connectionId?: string | null
  runtimeEnvironmentId?: string | null
  ownerUnresolved?: boolean
  workspaceId?: string | null
  /** An agent's folder shared with this account: it lives on its host, so nothing opens or copies a
   *  path on this computer for it. */
  hostOnly?: boolean
  refresh: {
    isRefreshing: boolean
    showRefreshSpinner: boolean
    handleRefresh: () => void
  }
  canRefresh: boolean
  canCollapseAll: boolean
  onCollapseAll: () => void
  showGitIgnoredFilesToggle: boolean
  showGitIgnoredFiles: boolean
  onToggleGitIgnoredFiles: () => void
  showDotfiles: boolean
  onToggleDotfiles: () => void
  sort: FileExplorerSort
  onSelectSortKey: (key: FileExplorerSortKey) => void
  onToggleSortDirection: () => void
  searchOpen: boolean
  hasActiveSearchFilters: boolean
  searchRegionId?: string
  searchToggleRef?: React.Ref<HTMLButtonElement>
  onToggleSearch: () => void
}

const SORT_KEY_LABELS: readonly {
  key: FileExplorerSortKey
  token: string
  fallback: string
}[] = [
  {
    key: 'name',
    token: 'components.fileExplorer.sortByName',
    fallback: 'Name (Folders First)'
  },
  {
    key: 'name-mixed',
    token: 'components.fileExplorer.sortByNameMixed',
    fallback: 'Name (Files and Folders Together)'
  },
  { key: 'modified', token: 'components.fileExplorer.sortByModified', fallback: 'Date Modified' },
  { key: 'created', token: 'components.fileExplorer.sortByCreated', fallback: 'Date Created' }
]
export function FileExplorerToolbar({
  repoName,
  worktreePath,
  hostOnly = false,
  connectionId,
  runtimeEnvironmentId,
  ownerUnresolved,
  workspaceId,
  refresh,
  canRefresh,
  canCollapseAll,
  onCollapseAll,
  showGitIgnoredFilesToggle,
  showGitIgnoredFiles,
  onToggleGitIgnoredFiles,
  showDotfiles,
  onToggleDotfiles,
  sort,
  onSelectSortKey,
  onToggleSortDirection,
  searchOpen,
  hasActiveSearchFilters,
  searchRegionId,
  searchToggleRef,
  onToggleSearch
}: FileExplorerToolbarProps): React.JSX.Element {
  const t = useTranslate()
  const isAscending = sort.direction === 'asc'
  const directionLabel = isAscending
    ? t('components.fileExplorer.sortAscending', 'Ascending')
    : t('components.fileExplorer.sortDescending', 'Descending')
  const toggleDotfilesShortcut = useOptionalShortcutLabel('fileExplorer.toggleDotfiles')
  const panelSearchShortcut = useOptionalShortcutLabel('page.search')
  const globalSearchShortcut = useOptionalShortcutLabel('sidebar.search.toggle')
  const searchShortcuts = [panelSearchShortcut, globalSearchShortcut].filter(
    (label, index, all): label is string => Boolean(label) && all.indexOf(label) === index
  )
  const searchLabel = t('auto.components.right.sidebar.SearchQueryRow.queryLabel', 'Search files')
  return (
    <div data-explorer-toolbar="" className="flex h-7 min-h-7 items-center gap-1.5 px-2">
      <span
        className="min-w-0 flex-1 truncate text-xs font-medium text-foreground"
        title={repoName}
      >
        {repoName}
      </span>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            ref={searchToggleRef}
            type="button"
            variant="ghost-muted-disclosure"
            size="icon-xs"
            data-explorer-search-toggle=""
            className="relative"
            aria-label={searchLabel}
            aria-expanded={searchOpen}
            aria-controls={searchRegionId}
            onClick={onToggleSearch}
          >
            <Search className="size-3" />
            {!searchOpen && hasActiveSearchFilters ? (
              <span className="absolute right-0.5 top-0.5 size-1.5 rounded-full bg-foreground" />
            ) : null}
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>
          {searchShortcuts.length > 0
            ? `${searchLabel} (${searchShortcuts.join(' / ')})`
            : searchLabel}
        </TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className={cn(
              'text-muted-foreground hover:text-foreground',
              !canCollapseAll && 'cursor-not-allowed opacity-50'
            )}
            aria-label={t(
              'auto.components.right.sidebar.FileExplorerToolbar.6026b16950',
              'Collapse All'
            )}
            aria-disabled={!canCollapseAll}
            // Native disabled buttons suppress Radix tooltip triggers in Chromium.
            onClick={(event) => {
              if (!canCollapseAll) {
                event.preventDefault()
                return
              }
              onCollapseAll()
            }}
          >
            <ListCollapse className="size-3" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>
          {t('auto.components.right.sidebar.FileExplorerToolbar.6026b16950', 'Collapse All')}
        </TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className={cn(
              'text-muted-foreground hover:text-foreground',
              !canRefresh && 'cursor-not-allowed opacity-50'
            )}
            aria-label={t(
              'auto.components.right.sidebar.FileExplorerToolbar.d95e30fe28',
              'Refresh Explorer'
            )}
            aria-disabled={!canRefresh || refresh.isRefreshing}
            disabled={refresh.isRefreshing}
            onClick={(event) => {
              if (!canRefresh) {
                event.preventDefault()
                return
              }
              refresh.handleRefresh()
            }}
          >
            {refresh.showRefreshSpinner ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <RefreshCw className="size-3" />
            )}
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>
          {t('auto.components.right.sidebar.FileExplorerToolbar.d95e30fe28', 'Refresh Explorer')}
        </TooltipContent>
      </Tooltip>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className="text-muted-foreground hover:text-foreground"
                aria-label={t(
                  'auto.components.right.sidebar.FileExplorerToolbar.31b4c3195d',
                  'More Explorer Actions'
                )}
              >
                <Ellipsis className="size-3" />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>
            {t(
              'auto.components.right.sidebar.FileExplorerToolbar.31b4c3195d',
              'More Explorer Actions'
            )}
          </TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" className="min-w-[12rem]">
          <DropdownMenuCheckboxItem checked={showDotfiles} onCheckedChange={onToggleDotfiles}>
            {t('auto.components.right.sidebar.FileExplorerToolbar.78f133232c', 'Show Dotfiles')}
            {toggleDotfilesShortcut ? (
              <DropdownMenuShortcut>{toggleDotfilesShortcut}</DropdownMenuShortcut>
            ) : null}
          </DropdownMenuCheckboxItem>
          {showGitIgnoredFilesToggle ? (
            <DropdownMenuCheckboxItem
              checked={showGitIgnoredFiles}
              onCheckedChange={onToggleGitIgnoredFiles}
            >
              {t(
                'auto.components.right.sidebar.FileExplorerToolbar.d238264654',
                'Show Git Ignored Files'
              )}
            </DropdownMenuCheckboxItem>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuLabel>{t('components.fileExplorer.sortBy', 'Sort By')}</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={sort.key}
            onValueChange={(value) => {
              if (isFileExplorerSortKey(value)) {
                onSelectSortKey(value)
              }
            }}
          >
            {SORT_KEY_LABELS.map(({ key, token, fallback }) => (
              <DropdownMenuRadioItem key={key} value={key}>
                {t(token, fallback)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuItem
            onSelect={(event) => {
              // Why: keep the menu open so direction can be flipped and compared
              // against the tree without reopening it each time.
              event.preventDefault()
              onToggleSortDirection()
            }}
          >
            {isAscending ? (
              <ArrowUpAZ className="size-3.5" />
            ) : (
              <ArrowDownAZ className="size-3.5" />
            )}
            {directionLabel}
          </DropdownMenuItem>
          {hostOnly ? null : (
            <>
              <DropdownMenuSeparator />
              <WorktreeOpenInMenuItems
                worktreePath={worktreePath}
                connectionId={connectionId}
                runtimeEnvironmentId={runtimeEnvironmentId}
                ownerUnresolved={ownerUnresolved}
                workspace={workspaceId ? { workspaceId } : null}
                formatLabel={(appName) =>
                  t(
                    'auto.components.right.sidebar.FileExplorerToolbar.openInApp',
                    'Open in {{app}}',
                    {
                      app: appName
                    }
                  )
                }
              />
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
