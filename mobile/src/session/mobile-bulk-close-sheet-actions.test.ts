import { describe, expect, it, vi } from 'vitest'
import { createBulkCloseSheetActions } from './mobile-bulk-close-sheet-actions'
import type { MobileSessionTab } from './mobile-session-route-types'

const terminal = (id: string): MobileSessionTab => ({
  type: 'terminal',
  id,
  title: id,
  terminal: `term-${id}`,
  isActive: false
})

describe('bulk close actions', () => {
  it.each([
    ['others', 'closeOtherTabs', ['a', 'c']],
    ['left', 'closeTabsToLeft', ['a']],
    ['right', 'closeTabsToRight', ['c']]
  ] as const)('closes %s only after the user confirms', async (mode, actionId, expectedIds) => {
    let answer: (confirmed: boolean) => void = () => {}
    const closeSessionTab = vi.fn((_tab: MobileSessionTab) => Promise.resolve())
    const switchSessionTab = vi.fn()
    const confirmBulkClose = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          answer = resolve
        })
    )
    const action = createBulkCloseSheetActions({
      sessionTabsRef: { current: [terminal('a'), terminal('b'), terminal('c')] },
      markdownDocs: new Map(),
      activeSessionTabIdRef: { current: 'a' },
      switchSessionTab,
      closeSessionTab,
      confirmBulkClose
    })('b').find((candidate) => candidate.id === actionId)
    if (!action) {
      throw new Error(`Missing bulk close action: ${actionId}`)
    }

    action.onPress()
    expect(closeSessionTab).not.toHaveBeenCalled()
    expect(switchSessionTab).not.toHaveBeenCalled()
    expect(confirmBulkClose).toHaveBeenCalledWith(mode)
    answer(true)
    await vi.waitFor(() => expect(closeSessionTab).toHaveBeenCalledTimes(expectedIds.length))
    expect(closeSessionTab.mock.calls.map(([tab]) => tab.id)).toEqual(expectedIds)
    if (mode !== 'right') {
      expect(switchSessionTab).toHaveBeenCalledWith(terminal('b'))
    } else {
      expect(switchSessionTab).not.toHaveBeenCalled()
    }
  })

  it('protects tabs pinned while confirmation is pending', async () => {
    let answer: (confirmed: boolean) => void = () => {}
    const tabs = { current: [terminal('a'), terminal('b'), terminal('c')] }
    const closeSessionTab = vi.fn((_tab: MobileSessionTab) => Promise.resolve())
    const action = createBulkCloseSheetActions({
      sessionTabsRef: tabs,
      markdownDocs: new Map(),
      activeSessionTabIdRef: { current: 'b' },
      switchSessionTab: vi.fn(),
      closeSessionTab,
      confirmBulkClose: () =>
        new Promise<boolean>((resolve) => {
          answer = resolve
        })
    })('b').find((candidate) => candidate.id === 'closeTabsToLeft')
    if (!action) {
      throw new Error('Missing close-left action')
    }

    action.onPress()
    tabs.current = [{ ...terminal('a'), isPinned: true }, terminal('b'), terminal('c')]
    answer(true)
    await Promise.resolve()
    expect(closeSessionTab).not.toHaveBeenCalled()
  })
})
