import { useMemo } from 'react'
import { SquareTerminal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import {
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { useTranslate } from '@/i18n/use-translate'
import {
  canDirectResumeChatInTerminal,
  resolveDirectResumeChatIdentity,
  runDirectResumeChatInTerminal,
  useDirectResumeChatPending
} from '../../../tab-bar/session-actions/fork-chat-to-terminal-direct-resume'
import type {
  NativeChatCliForkIdentity,
  NativeChatTabSession
} from '../../../tab-bar/session-actions/tab-session-history-switch'

function createExecutionHostSelector(
  tabId: string,
  worktreeId: string,
  sessionId: string,
  agent: NativeChatTabSession['agent']
) {
  let worktrees: AppState['worktreesByRepo'] | undefined
  let folders: AppState['folderWorkspaces'] | undefined
  let groups: AppState['projectGroups'] | undefined
  let repos: AppState['repos'] | undefined
  let scope: NativeChatCliForkIdentity['executionHostScope'] | null = null
  return (state: AppState) => {
    const nextWorktrees = selectWorktreesByRepo(state)
    const nextFolders = selectFolderWorkspaces(state)
    if (
      worktrees !== nextWorktrees ||
      folders !== nextFolders ||
      groups !== state.projectGroups ||
      repos !== state.repos
    ) {
      scope =
        resolveDirectResumeChatIdentity(state, {
          tab: { id: tabId, worktreeId },
          nativeChat: { sessionId, agent }
        })?.executionHostScope ?? null
      worktrees = nextWorktrees
      folders = nextFolders
      groups = state.projectGroups
      repos = state.repos
    }
    return scope
  }
}

export function NativeChatResumeInCliButton({
  tabId,
  worktreeId,
  nativeChat
}: {
  tabId: string
  worktreeId: string
  nativeChat: NativeChatTabSession
}): React.JSX.Element | null {
  const t = useTranslate()
  const tab = { id: tabId, worktreeId }
  const { sessionId, agent: nativeAgent } = nativeChat
  const selectExecutionHost = useMemo(
    () => createExecutionHostSelector(tabId, worktreeId, sessionId, nativeAgent),
    [tabId, worktreeId, sessionId, nativeAgent]
  )
  const executionHostScope = useAppStore(selectExecutionHost)
  const pending = useDirectResumeChatPending(
    executionHostScope ? { executionHostScope, sessionId: nativeChat.sessionId } : null
  )
  const agent = canDirectResumeChatInTerminal(nativeChat.agent) ? nativeChat.agent : undefined
  const label = t(
    'components.tab.bar.SortableTabContextMenu.switchToTerminalView',
    'Continue in terminal'
  )
  if (!executionHostScope || !agent) {
    return null
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="pane-title"
          size="icon-xs"
          aria-label={label}
          disabled={pending}
          aria-busy={pending || undefined}
          onClick={(event) => {
            event.stopPropagation()
            void runDirectResumeChatInTerminal({ tab, nativeChat, agent })
          }}
        >
          <SquareTerminal className="size-3" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
