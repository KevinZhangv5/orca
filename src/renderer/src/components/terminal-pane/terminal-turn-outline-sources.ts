// Adapts the two places a pane's conversation turns can live — xterm scrollback
// and a native-chat transcript — onto the outline's read/select contract.

import type { Terminal } from '@xterm/xterm'
import {
  getNativeChatOutlineSource,
  type NativeChatOutlineSource
} from '../native-chat/native-chat-outline-registry'
import type { TerminalTurnOutlineSnapshot } from './TerminalTurnOutline'
import {
  resolveActiveTurnMark,
  scanTerminalTurnMarks,
  type TurnMarkKind
} from './terminal-turn-scan'

// Agent marks also cover tool-call lines, which would bury the prompts this
// outline exists to surface. Kept as a list so replies can be opted back in.
const OUTLINE_KINDS: readonly TurnMarkKind[] = ['user']

/** Entry ids are the buffer line rendered as a string; `parseTerminalOutlineEntryId`
 *  turns one back into the line `scrollToLine` wants. */
export function readTerminalTurnOutline(terminal: Terminal): TerminalTurnOutlineSnapshot {
  const marks = scanTerminalTurnMarks(terminal).filter((mark) => OUTLINE_KINDS.includes(mark.kind))
  const active = resolveActiveTurnMark(marks, terminal.buffer.active.viewportY, OUTLINE_KINDS)
  return {
    entries: marks.map((mark) => ({ id: String(mark.line), text: mark.text })),
    activeId: active ? String(active.line) : null
  }
}

export function parseTerminalOutlineEntryId(id: string): number | null {
  const line = Number(id)
  return Number.isInteger(line) ? line : null
}

/** Null when the pane is in chat mode but its transcript hasn't mounted yet —
 *  the caller falls back to the terminal source rather than rendering nothing. */
export function getChatTurnOutlineSource(paneKey: string): NativeChatOutlineSource | null {
  return getNativeChatOutlineSource(paneKey)
}

export function readChatTurnOutline(source: NativeChatOutlineSource): TerminalTurnOutlineSnapshot {
  const { turns, hasMore } = source.read()
  return {
    entries: turns,
    // Why null: the chat list has no viewport-derived "current turn" the way a
    // terminal buffer does, and guessing one would highlight the wrong row.
    activeId: null,
    hasMore
  }
}
