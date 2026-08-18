// Picks the outline's data source for a pane. In chat mode the visible surface
// is the transcript, so scrolling the terminal underneath it would look like the
// click did nothing — the bug this split exists to fix.

import { useCallback } from 'react'
import type { Terminal } from '@xterm/xterm'
import { TerminalTurnOutline, type TerminalTurnOutlineSnapshot } from './TerminalTurnOutline'
import {
  getChatTurnOutlineSource,
  parseTerminalOutlineEntryId,
  readChatTurnOutline,
  readTerminalTurnOutline
} from './terminal-turn-outline-sources'

export function PaneTurnOutline({
  terminal,
  paneKey,
  isChatViewMode,
  onSelectTurnLine
}: {
  terminal: Terminal
  /** Null for panes with no stable leaf id; those can only use the terminal source. */
  paneKey: string | null
  isChatViewMode: boolean
  onSelectTurnLine?: (terminal: Terminal, line: number) => void
}): React.JSX.Element {
  // Resolved per call, not per render: the transcript can mount after the header.
  const chatSource = useCallback(
    () => (isChatViewMode && paneKey ? getChatTurnOutlineSource(paneKey) : null),
    [isChatViewMode, paneKey]
  )

  const read = useCallback((): TerminalTurnOutlineSnapshot => {
    const chat = chatSource()
    return chat ? readChatTurnOutline(chat) : readTerminalTurnOutline(terminal)
  }, [chatSource, terminal])

  const onSelect = useCallback(
    (id: string): void => {
      const chat = chatSource()
      if (chat) {
        chat.scrollToMessage(id)
        return
      }
      const line = parseTerminalOutlineEntryId(id)
      if (line !== null) {
        onSelectTurnLine?.(terminal, line)
      }
    },
    [chatSource, onSelectTurnLine, terminal]
  )

  const onLoadEarlier = useCallback((): void => {
    chatSource()?.loadEarlier()
  }, [chatSource])

  return <TerminalTurnOutline read={read} onSelect={onSelect} onLoadEarlier={onLoadEarlier} />
}
