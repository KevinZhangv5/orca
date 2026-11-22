import { useEffect, useLayoutEffect, useRef } from 'react'
import { registerNativeChatOutlineSource } from './native-chat-outline-registry'
import type { NativeChatRailItem } from './viewport/rail/native-chat-message-rail-items'

export function useNativeChatPaneOutline(
  paneKey: string | undefined,
  items: readonly NativeChatRailItem[],
  hasMore: boolean,
  loadEarlier: () => void,
  selectItem: (item: NativeChatRailItem) => void
): void {
  const current = useRef({ items, hasMore, loadEarlier, selectItem })
  useLayoutEffect(() => {
    current.current = { items, hasMore, loadEarlier, selectItem }
  }, [items, hasMore, loadEarlier, selectItem])
  useEffect(() => {
    if (!paneKey) {
      return
    }
    return registerNativeChatOutlineSource(paneKey, {
      read: () => ({
        turns: current.current.items
          .filter((item) => item.text)
          .map(({ id, text }) => ({ id, text })),
        hasMore: current.current.hasMore
      }),
      scrollToMessage: (messageId) => {
        const item = current.current.items.find(({ id }) => id === messageId)
        if (item) {
          current.current.selectItem(item)
        }
      },
      loadEarlier: () => current.current.loadEarlier()
    })
  }, [paneKey])
}
