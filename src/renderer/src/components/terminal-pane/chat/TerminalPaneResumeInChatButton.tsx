import { shallow } from '@/store/shallow'
import { MessagesSquare } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreWithHostStatuses } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { resolveCliChatResumeSource } from '../../tab-bar/session-actions/cli-chat-resume-source'
import {
  runCliChatResume,
  useCliChatResumePending
} from '../../tab-bar/session-actions/cli-chat-resume-run'
import {
  resolveEmptyCliToChatTarget,
  runEmptyCliToChatSwitch,
  useEmptyCliToChatPending
} from '../../tab-bar/session-actions/fork-empty-cli-to-chat-switch'

export function TerminalPaneResumeInChatButton({
  tabId,
  worktreeId,
  paneKey
}: {
  tabId: string
  worktreeId: string
  paneKey: string
}): React.JSX.Element {
  const t = useTranslate()
  const source = useAppStoreWithHostStatuses(
    (state, statuses) =>
      resolveCliChatResumeSource(state, statuses, {
        tab: { id: tabId, worktreeId },
        paneKey
      }),
    shallow
  )
  const emptyTarget = useAppStoreWithHostStatuses(
    (state, statuses) =>
      source
        ? null
        : resolveEmptyCliToChatTarget(state, statuses, { tab: { id: tabId, worktreeId }, paneKey }),
    shallow
  )
  const resumePending = useCliChatResumePending(source)
  const emptyPending = useEmptyCliToChatPending(emptyTarget)
  const pending = resumePending || emptyPending
  const updateRequired = source?.hostUpdateRequired === true
  const label = t('components.tab.bar.SortableTabContextMenu.switchToChatView', 'Continue in chat')
  const tooltip = updateRequired
    ? t(
        'components.native-chat.resumeInNewChat.hostUpdateRequired',
        'Update Orca on this host to continue in Chat UI.'
      )
    : label

  return (
    <Tooltip>
      {/* A disabled button gets no pointer events, so the span carries the update tooltip. */}
      <TooltipTrigger asChild>
        <span className="inline-flex" tabIndex={updateRequired ? 0 : undefined}>
          <Button
            type="button"
            variant="pane-title"
            size="icon-xs"
            // A disabled button's tooltip is unreachable by screen readers, so the label carries the reason.
            aria-label={updateRequired ? `${label}. ${tooltip}` : label}
            disabled={(!source && !emptyTarget) || pending || updateRequired}
            aria-busy={pending || undefined}
            onClick={(event) => {
              event.stopPropagation()
              if (source) {
                void runCliChatResume(source, true)
              } else if (emptyTarget) {
                void runEmptyCliToChatSwitch(emptyTarget)
              }
            }}
          >
            <MessagesSquare className="size-3" />
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={4}>
        {tooltip}
      </TooltipContent>
    </Tooltip>
  )
}
