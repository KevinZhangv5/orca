// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { getDefaultSettings } from '../../../shared/orca-profiles/constants'
import type { Tab } from '../../../shared/workspace-layout/tab-groups/tab-types'
import { useStaleAgentTabCleanup } from './use-stale-agent-tab-cleanup'

const mocks = vi.hoisted(() => ({
  drafts: vi.fn<() => Promise<void>>(),
  closeStructured: vi.fn<(tab: Tab, signal: AbortSignal, days: number) => Promise<void>>(),
  closeTerminal: vi.fn(),
  paired: vi.fn(() => false),
  visible: vi.fn(() => true),
  subscribeVisibility: vi.fn<(check: () => void) => () => void>(),
  subscribeResume: vi.fn<(check: () => void) => () => void>()
}))

vi.mock('@/store', async () => {
  const { create } = await import('zustand')
  return {
    useAppStore: create(() => ({
      settings: null,
      unifiedTabsByWorktree: {
        workspace: [{ id: 'test-chat', contentType: 'agent-session' }]
      }
    }))
  }
})
vi.mock('@/components/native-chat/drafts/native-chat-composer-draft-load', () => ({
  waitForNativeChatComposerDrafts: mocks.drafts
}))
vi.mock('@/lib/stale-structured-agent-tab', () => ({
  closeStaleStructuredAgentTab: mocks.closeStructured
}))
vi.mock('@/lib/stale-terminal-agent-tab', () => ({
  closeStaleTerminalAgentTab: mocks.closeTerminal
}))
vi.mock('@/app-shell/chrome/desktop-window-chrome', () => ({
  isPairedWebClientWindow: mocks.paired
}))
vi.mock('@/lib/window-activity/window-park-visibility', () => ({
  getWindowParkVisible: mocks.visible,
  subscribeWindowParkVisibility: mocks.subscribeVisibility
}))

const HOUR_MS = 60 * 60 * 1000
const stopVisibility = vi.fn()
const stopResume = vi.fn()

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  useAppStore.setState({
    settings: { ...getDefaultSettings('/home'), staleAgentTabCloseDays: undefined }
  })
  mocks.drafts.mockResolvedValue(undefined)
  mocks.closeStructured.mockResolvedValue(undefined)
  mocks.paired.mockReturnValue(false)
  mocks.visible.mockReturnValue(true)
  mocks.subscribeVisibility.mockReturnValue(stopVisibility)
  mocks.subscribeResume.mockReturnValue(stopResume)
  vi.stubGlobal('api', { ui: { onSystemResumed: mocks.subscribeResume } })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('waits for both startup readiness and draft loading before the first scan', async () => {
  const drafts = Promise.withResolvers<void>()
  mocks.drafts.mockReturnValue(drafts.promise)
  const { rerender } = renderHook(({ ready }) => useStaleAgentTabCleanup(ready), {
    initialProps: { ready: false }
  })
  expect(mocks.drafts).not.toHaveBeenCalled()
  rerender({ ready: true })
  expect(mocks.drafts).toHaveBeenCalledTimes(1)
  expect(mocks.closeStructured).not.toHaveBeenCalled()
  await act(async () => drafts.resolve())
  expect(mocks.closeStructured).toHaveBeenCalledTimes(1)
})

it('coalesces overlapping ticks and scans again when the desktop wakes visible', async () => {
  const close = Promise.withResolvers<void>()
  mocks.closeStructured.mockReturnValueOnce(close.promise)
  const { unmount } = renderHook(() => useStaleAgentTabCleanup(true))
  await act(async () => vi.advanceTimersByTimeAsync(HOUR_MS))
  expect(mocks.closeStructured).toHaveBeenCalledTimes(1)
  const resume = mocks.subscribeResume.mock.calls[0]?.[0]
  const visibility = mocks.subscribeVisibility.mock.calls[0]?.[0]
  mocks.visible.mockReturnValue(false)
  await act(async () => {
    resume?.()
    close.resolve()
  })
  expect(mocks.closeStructured).toHaveBeenCalledTimes(1)
  mocks.visible.mockReturnValue(true)
  await act(async () => visibility?.())
  expect(mocks.closeStructured).toHaveBeenCalledTimes(2)
  unmount()
  await act(async () => vi.advanceTimersByTimeAsync(HOUR_MS))
  expect(mocks.closeStructured).toHaveBeenCalledTimes(2)
  expect(stopResume).toHaveBeenCalledOnce()
  expect(stopVisibility).toHaveBeenCalledOnce()
})

it('aborts a pending scan and runs the new mount after the old scan releases ownership', async () => {
  const close = Promise.withResolvers<void>()
  mocks.closeStructured.mockReturnValueOnce(close.promise)
  const first = renderHook(() => useStaleAgentTabCleanup(true))
  await act(async () => {})
  const signal = mocks.closeStructured.mock.calls[0]?.[1]
  first.unmount()
  expect(signal?.aborted).toBe(true)
  renderHook(() => useStaleAgentTabCleanup(true))
  expect(mocks.closeStructured).toHaveBeenCalledTimes(1)
  await act(async () => close.resolve())
  expect(mocks.closeStructured).toHaveBeenCalledTimes(2)
})

it('never starts scanning from the paired web renderer', async () => {
  mocks.paired.mockReturnValue(true)
  renderHook(() => useStaleAgentTabCleanup(true))
  await act(async () => vi.advanceTimersByTimeAsync(HOUR_MS))
  expect(mocks.drafts).not.toHaveBeenCalled()
  expect(mocks.subscribeResume).not.toHaveBeenCalled()
})

it.each([0, 90])('aborts a pending scan when the policy changes to %i days', async (days) => {
  const close = Promise.withResolvers<void>()
  mocks.closeStructured.mockReturnValueOnce(close.promise)
  renderHook(() => useStaleAgentTabCleanup(true))
  await act(async () => {})
  const signal = mocks.closeStructured.mock.calls[0]?.[1]

  await act(async () => {
    useAppStore.setState({
      settings: { ...getDefaultSettings('/home'), staleAgentTabCloseDays: days }
    })
  })
  expect(signal?.aborted).toBe(true)
  expect(mocks.closeStructured).toHaveBeenCalledTimes(1)

  await act(async () => close.resolve())
  if (days === 0) {
    await act(async () => vi.advanceTimersByTimeAsync(HOUR_MS))
    expect(mocks.closeStructured).toHaveBeenCalledTimes(1)
  } else {
    expect(mocks.closeStructured).toHaveBeenCalledTimes(2)
    expect(mocks.closeStructured.mock.calls[1]?.[2]).toBe(days)
  }
})

it('waits for persisted settings before applying the cleanup policy', async () => {
  useAppStore.setState({ settings: null })
  renderHook(() => useStaleAgentTabCleanup(true))
  await act(async () => vi.advanceTimersByTimeAsync(HOUR_MS))
  expect(mocks.drafts).not.toHaveBeenCalled()

  await act(async () => {
    useAppStore.setState({
      settings: { ...getDefaultSettings('/home'), staleAgentTabCloseDays: 0 }
    })
  })
  expect(mocks.drafts).not.toHaveBeenCalled()

  await act(async () => {
    useAppStore.setState({
      settings: { ...getDefaultSettings('/home'), staleAgentTabCloseDays: undefined }
    })
  })
  expect(mocks.closeStructured.mock.calls[0]?.[2]).toBe(30)
})
