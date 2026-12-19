import type { TerminalTab } from '../../../../../shared/workspace-layout/terminal-tab-types'
import { CliChatResumeMenuItems } from './CliChatResumeMenuItems'
import { DirectResumeChatMenuItems } from './fork-direct-resume-chat-menu-items'
import type { NativeChatTabSession } from './tab-session-history-switch'

export function TabSessionSurfaceSwitchMenuItems(props: {
  tab: Pick<TerminalTab, 'id' | 'worktreeId'>
  nativeChat?: NativeChatTabSession
  leadingSeparator: boolean
  onComplete?: () => void
}): React.JSX.Element | null {
  return props.nativeChat ? (
    <DirectResumeChatMenuItems {...props} nativeChat={props.nativeChat} />
  ) : (
    <CliChatResumeMenuItems {...props} />
  )
}
