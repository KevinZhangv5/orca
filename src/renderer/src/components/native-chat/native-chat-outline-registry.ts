// The pane header and the chat transcript live in sibling portals with no
// common React ancestor, so the outline button can't reach the message list
// through props. Each mounted list publishes its own reader/scroller here,
// keyed by pane, and the header looks it up when the pane is in chat mode.

import {
  isTextBlock,
  type NativeChatMessage
} from '../../../../shared/native-chat/native-chat-types'

export type NativeChatOutlineTurn = {
  /** The message id — what `scrollToMessage` takes and what the DOM row carries. */
  id: string
  text: string
}

export type NativeChatOutlineSnapshot = {
  turns: NativeChatOutlineTurn[]
  /** Older history not yet paged in; the outline offers to load it. */
  hasMore: boolean
}

export type NativeChatOutlineSource = {
  read: () => NativeChatOutlineSnapshot
  scrollToMessage: (messageId: string) => void
  loadEarlier: () => void
}

const sourcesByPaneKey = new Map<string, NativeChatOutlineSource>()

/** Returns the unregister callback; a re-register for the same pane wins so a
 *  remount never leaves the previous list's stale closures behind. */
export function registerNativeChatOutlineSource(
  paneKey: string,
  source: NativeChatOutlineSource
): () => void {
  sourcesByPaneKey.set(paneKey, source)
  return () => {
    if (sourcesByPaneKey.get(paneKey) === source) {
      sourcesByPaneKey.delete(paneKey)
    }
  }
}

export function getNativeChatOutlineSource(paneKey: string): NativeChatOutlineSource | null {
  return sourcesByPaneKey.get(paneKey) ?? null
}

const OUTLINE_TEXT_MAX_LENGTH = 120

/** One line of prompt text for the outline row. Images and tool blocks carry no
 *  readable label, so a message made only of those yields an empty string and
 *  is dropped by `nativeChatOutlineTurns`. */
export function nativeChatOutlineTextFor(message: NativeChatMessage): string {
  const text = message.blocks
    .filter((block) => isTextBlock(block))
    .map((block) => block.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > OUTLINE_TEXT_MAX_LENGTH ? `${text.slice(0, OUTLINE_TEXT_MAX_LENGTH)}…` : text
}

/** Prompts only — the same scope the terminal outline uses, so switching view
 *  modes doesn't change what the outline means. */
export function nativeChatOutlineTurns(
  messages: readonly NativeChatMessage[]
): NativeChatOutlineTurn[] {
  const turns: NativeChatOutlineTurn[] = []
  for (const message of messages) {
    if (message.role !== 'user') {
      continue
    }
    const text = nativeChatOutlineTextFor(message)
    if (text.length === 0) {
      continue
    }
    turns.push({ id: message.id, text })
  }
  return turns
}
