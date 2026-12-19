import { useState } from 'react'
import { ContextMenuSeparator } from '@/components/ui/context-menu'
import { useAppStore } from '@/store/index'
import type { TerminalTab } from '../../../../../shared/workspace-layout/terminal-tab-types'
import { AiVaultSessionSurfaceSwitchMenuItems } from '../../right-sidebar/ai-vault/session-list/AiVaultSessionSurfaceSwitchMenuItems'
import { CliChatResumeMenuItems } from './CliChatResumeMenuItems'
import {
  canDirectResumeChatInTerminal,
  resolveDirectResumeChatIdentity,
  runDirectResumeChatInTerminal,
  useDirectResumeChatPending
} from './fork-chat-to-terminal-direct-resume'
import type { NativeChatTabSession } from './tab-session-history-switch'

function DirectResumeChatMenuItems({
  tab,
  nativeChat,
  leadingSeparator,
  onComplete
}: {
  tab: Pick<TerminalTab, 'id' | 'worktreeId'>
  nativeChat: NativeChatTabSession
  leadingSeparator: boolean
  onComplete?: () => void
}): React.JSX.Element | null {
  const [identity] = useState(() =>
    resolveDirectResumeChatIdentity(useAppStore.getState(), { tab, nativeChat })
  )
  const pending = useDirectResumeChatPending(identity)
  const agent = canDirectResumeChatInTerminal(nativeChat.agent) ? nativeChat.agent : undefined
  if (!identity || !agent) {
    return null
  }
  return (
    <>
      {leadingSeparator ? <ContextMenuSeparator /> : null}
      <AiVaultSessionSurfaceSwitchMenuItems
        action="switch"
        menuKind="context"
        tooltipSide="right"
        cliPending={pending}
        onResumeInNewCli={(event) => {
          event.preventDefault()
          void runDirectResumeChatInTerminal({ tab, nativeChat, agent, onComplete })
        }}
      />
    </>
  )
}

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
