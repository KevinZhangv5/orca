export type BulkTabCloseMode = 'others' | 'left' | 'right'

type BulkClosableTab = {
  id: string
  isDirty?: boolean
  isPinned?: boolean
}

// Skip dirty documents during bulk close because mobile has no save prompt to protect unsaved edits.
export function selectBulkCloseTabs<T extends BulkClosableTab>(
  tabs: readonly T[],
  anchorTabId: string,
  mode: BulkTabCloseMode = 'others'
): T[] {
  const anchorIndex = tabs.findIndex((tab) => tab.id === anchorTabId)
  if (anchorIndex === -1) {
    return []
  }
  const candidates =
    mode === 'others'
      ? tabs.filter((_, index) => index !== anchorIndex)
      : mode === 'left'
        ? tabs.slice(0, anchorIndex)
        : tabs.slice(anchorIndex + 1)
  return candidates.filter((tab) => tab.isDirty !== true && tab.isPinned !== true)
}
