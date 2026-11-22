// Picks the outline's data source for a pane. In chat mode the visible surface
// is the transcript, so scrolling the terminal underneath it would look like the
// click did nothing — the bug this split exists to fix.

import { useCallback, useMemo } from 'react'
import type { Terminal } from '@xterm/xterm'
import { makePaneKey } from '../../../../shared/workspace-layout/stable-pane-id'
import { TerminalTurnOutline, type TerminalTurnOutlineSnapshot } from './TerminalTurnOutline'
import {
  getChatTurnOutlineSource,
  parseTerminalOutlineEntryId,
  readChatTurnOutline,
  readTerminalTurnOutline
} from './terminal-turn-outline-sources'

/** makePaneKey throws on a non-UUID leaf id, and this renders inside the pane
 *  header — a throw there takes the whole header down. No key just means the
 *  terminal source, which is the pre-chat behaviour anyway. */
function paneKeyOrNull(tabId: string, leafId: string): string | null {
  try {
    return makePaneKey(tabId, leafId)
  } catch {
    return null
  }
}

export function PaneTurnOutline({
  terminal,
  tabId,
  leafId,
  isChatViewMode,
  onSelectTurnLine
}: {
  terminal: Terminal
  tabId: string
  leafId: string
  isChatViewMode: boolean
  onSelectTurnLine?: (terminal: Terminal, line: number) => void
}): React.JSX.Element {
  const paneKey = useMemo(() => paneKeyOrNull(tabId, leafId), [tabId, leafId])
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
