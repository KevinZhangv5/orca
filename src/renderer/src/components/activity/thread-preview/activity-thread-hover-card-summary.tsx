import React, { useCallback, useMemo } from 'react'
import { AgentTypeIcon } from '@/components/agent/icons/agent-type-icon'
import { formatAgentTypeLabel } from '../../../../../shared/agent-status/presentation/agent-type-label'
import CommentMarkdown from '../../comment-markdown/CommentMarkdown'
import { EventTime, ThreadAgentStateIndicator } from '../thread-list/activity-thread-controls'
import {
  activityThreadRowCopy,
  threadAgentStateLabel
} from '../threads/activity-thread-presentation'
import { cn } from '@/lib/class-names'
import { Copy, FolderGit2, LocateFixed } from 'lucide-react'
import { useAppStore } from '@/store/index'
import { jumpToWorktreeFromSidebar } from '@/lib/workspace/activation/worktree-jump-navigation'
import { useTranslate } from '@/i18n/use-translate'
import { toast } from 'sonner'
import { RepoBadgeMark } from '@/components/repo/RepoBadgeLabel'
import { getWorktreeGitIdentityDisplay } from '../../../../../shared/worktree/row-display/git-identity-display'
import { formatClipboardFilePath } from '@/lib/clipboard/clipboard-file-path'
import { getWorktreeRowLocalPathOpenOwner } from '@/lib/workspace/ownership/worktree-row-open-in-owner'
import {
  getWorktreeExecutionHostId,
  parseExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { getHostDisplayLabelOverrides } from '../../../../../shared/execution-host/host-setting-overrides'
import { getTranslatedExecutionHostLabel } from '../../../runtime/hosts/display/execution-host-label'
import { MetadataActionIcon } from '../../sidebar/workspace-card/metadata/WorktreeCardMetadataControls'
import { getActivityThreadWorkspaceTitle } from '@/lib/workspace/activity/activity-thread-display'
import type { AgentPaneThread } from '../threads/activity-thread-types'

export function ActivityThreadHoverCardSummary({
  thread,
  settings,
  onJumpToWorkspace,
  canJumpToWorkspace
}: {
  thread: AgentPaneThread
  settings: GlobalSettings | null | undefined
  onJumpToWorkspace?: (event: React.MouseEvent) => void
  canJumpToWorkspace?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const { worktree, repo } = thread
  const sshTargetLabels = useAppStore((s) => s.sshTargetLabels)
  const runtimeEnvironments = useAppStore((s) => s.runtimeEnvironments)
  const executionHostId = getWorktreeExecutionHostId(worktree, repo ?? undefined)
  const parsedHost = parseExecutionHostId(executionHostId)
  const hostLabelOverrides = useMemo(() => getHostDisplayLabelOverrides(settings), [settings])
  // The local machine is the default; only another host is worth naming in the preview.
  const remoteHostLabel = useMemo(() => {
    if (!parsedHost || parsedHost.kind === 'local') {
      return null
    }
    const override = hostLabelOverrides.get(executionHostId)
    if (override) {
      return override
    }
    if (parsedHost.kind === 'runtime') {
      const environment = runtimeEnvironments.find((entry) => entry.id === parsedHost.environmentId)
      if (environment?.name) {
        return environment.name
      }
    }
    if (parsedHost.kind === 'ssh') {
      const target = sshTargetLabels.get(parsedHost.targetId)
      if (target) {
        return target
      }
    }
    return getTranslatedExecutionHostLabel(executionHostId)
  }, [executionHostId, hostLabelOverrides, parsedHost, runtimeEnvironments, sshTargetLabels])
  const { taskTitle, needsAttention } = activityThreadRowCopy(thread, t)
  const branchIdentityDisplay = useMemo(() => getWorktreeGitIdentityDisplay(worktree), [worktree])
  const workspaceTitle = getActivityThreadWorkspaceTitle(worktree)
  const branchLabel =
    branchIdentityDisplay?.kind === 'branch'
      ? branchIdentityDisplay.branchName
      : branchIdentityDisplay?.sidebarLabel
  const workspaceDetails = [
    workspaceTitle,
    branchLabel === workspaceTitle ? undefined : branchLabel,
    remoteHostLabel,
    worktree.path
  ]
    .filter(Boolean)
    .join('\n')
  const copyPathLabel = t('auto.components.activity.ActivityThreadHoverCard.copyPath', 'Copy path')

  const isKnownWorktree = useAppStore((s) =>
    Boolean(s.getKnownWorktreeById(worktree.id, executionHostId))
  )
  const canJump = canJumpToWorkspace ?? isKnownWorktree

  const handleJumpToWorkspace = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation()
      if (onJumpToWorkspace) {
        onJumpToWorkspace(event)
      } else {
        const state = useAppStore.getState()
        if (state.getKnownWorktreeById(worktree.id, executionHostId)) {
          state.acknowledgeAgents([thread.paneKey], undefined, 'explicit')
          jumpToWorktreeFromSidebar(worktree.id, { executionHostId })
        }
      }
    },
    [executionHostId, onJumpToWorkspace, thread.paneKey, worktree.id]
  )

  const handleCopyPath = useCallback(async () => {
    if (!worktree.path) {
      return
    }
    try {
      const owner = getWorktreeRowLocalPathOpenOwner(
        useAppStore.getState(),
        worktree,
        repo?.connectionId
      )
      await window.api.ui.writeClipboardText(formatClipboardFilePath(worktree.path, owner))
      toast.success(
        t('auto.components.activity.ActivityThreadHoverCard.pathCopied', 'Path copied to clipboard')
      )
    } catch {
      toast.error(
        t('auto.components.activity.ActivityThreadHoverCard.copyPathFailed', 'Failed to copy path')
      )
    }
  }, [repo?.connectionId, t, worktree])

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="inline-flex shrink-0">
            <AgentTypeIcon agentType={thread.agentType} size={14} />
          </span>
          <span className="truncate text-[12px] font-semibold text-foreground">
            {formatAgentTypeLabel(thread.agentType)}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
          <ThreadAgentStateIndicator thread={thread} />
          <span
            className={cn(
              'text-[11px] font-medium capitalize',
              needsAttention ? 'text-agent-question-text' : 'text-muted-foreground'
            )}
          >
            {threadAgentStateLabel(thread, t)}
          </span>
          <span className="text-muted-foreground/40">•</span>
          <EventTime timestamp={thread.latestTimestamp} compact />
        </div>
      </div>

      <div className="break-words text-[13px] font-semibold leading-snug text-foreground">
        {taskTitle}
      </div>

      {thread.responsePreview ? (
        <div className="max-h-36 overflow-y-auto break-words rounded-md border border-border/40 bg-accent/40 p-2 text-[11.5px] leading-relaxed text-foreground/80 scrollbar-sleek">
          <CommentMarkdown
            content={thread.responsePreview}
            singleTildeStrikethrough={false}
            className="text-[11.5px] leading-relaxed [&_*]:!m-0 [&_*]:!p-0"
          />
        </div>
      ) : null}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-xs" title={workspaceDetails}>
          <FolderGit2 className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="shrink-0 text-2xs font-semibold text-muted-foreground">
            {t('auto.components.activity.ActivityThreadHoverCard.workspace', 'Workspace')}
          </span>
          {repo && repo.displayName !== workspaceTitle ? (
            <span className="flex max-w-[50%] min-w-0 items-center gap-1">
              <RepoBadgeMark color={repo.badgeColor} />
              <span className="truncate font-semibold" title={repo.displayName}>
                {repo.displayName}
              </span>
            </span>
          ) : null}
          <span className="truncate">{workspaceTitle}</span>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {worktree.path ? (
            <MetadataActionIcon label={copyPathLabel} onClick={handleCopyPath}>
              <Copy className="size-3" />
            </MetadataActionIcon>
          ) : null}
          {canJump ? (
            <MetadataActionIcon
              label={t(
                'auto.components.activity.ActivityThreadHoverCard.jumpToWorkspace',
                'Jump to workspace'
              )}
              onClick={handleJumpToWorkspace}
            >
              <LocateFixed className="size-3" />
            </MetadataActionIcon>
          ) : null}
        </div>
      </div>
    </div>
  )
}
