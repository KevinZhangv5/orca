import type { AppState } from '@/store/types'
import type { RuntimeStatuses } from '@/store/slices/runtime-status/views/runtime-status-owner'
import {
  resolveCliChatResumeSource,
  type CliChatResumeSource
} from '../../tab-bar/session-actions/cli-chat-resume-source'
import {
  runCliChatResume,
  useCliChatResumePending
} from '../../tab-bar/session-actions/cli-chat-resume-run'
import {
  resolveEmptyCliToChatTarget,
  runEmptyCliToChatSwitch,
  useEmptyCliToChatPending,
  type EmptyCliToChatTarget
} from '../../tab-bar/session-actions/fork-empty-cli-to-chat-switch'
import { resolvePaneResumeInNewChatOffer } from '../../tab-bar/session-actions/tab-session-history-switch'

type PaneTarget = { tab: { id: string; worktreeId: string }; paneKey: string }
type ChatTarget = CliChatResumeSource | EmptyCliToChatTarget

export function resolvePaneChatTarget(
  state: AppState,
  statuses: RuntimeStatuses,
  args: PaneTarget
): ChatTarget | null {
  return (
    resolveCliChatResumeSource(state, statuses, args) ??
    resolveEmptyCliToChatTarget(state, statuses, args)
  )
}

export function runPaneChatSwitch(target: ChatTarget) {
  return 'providerSessionId' in target
    ? runCliChatResume(target, true)
    : runEmptyCliToChatSwitch(target)
}

export function usePaneChatSwitchState(target: ChatTarget | null) {
  const source = target && 'providerSessionId' in target ? target : null
  const emptyTarget = target && !('providerSessionId' in target) ? target : null
  const resumePending = useCliChatResumePending(source)
  const emptyPending = useEmptyCliToChatPending(emptyTarget)
  return {
    pending: resumePending || emptyPending,
    updateRequired: source?.hostUpdateRequired === true
  }
}

export function resolvePaneChatOffer(
  state: AppState,
  statuses: RuntimeStatuses,
  pane: { tabId: string; worktreeId: string; paneKey: string }
) {
  const offer = resolvePaneResumeInNewChatOffer(state, statuses, pane)
  if (offer !== null) {
    return offer
  }
  return resolveEmptyCliToChatTarget(state, statuses, {
    tab: { id: pane.tabId, worktreeId: pane.worktreeId },
    paneKey: pane.paneKey
  })
    ? 'available'
    : null
}
