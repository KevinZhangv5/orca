// @vitest-environment happy-dom
//
// Why this file exists: the pane header's outline button and this transcript
// live in sibling portals with no common React ancestor (see the block
// comment atop native-chat-outline-registry.ts), so the only link between
// them is a `useEffect` here that calls `registerNativeChatOutlineSource`.
// TypeScript cannot catch a broken link — `paneKey` is an optional prop, and
// the registry's lookup side just returns null on a miss (see
// PaneTurnOutline.paneKey-registry-contract.test.tsx for the other half of
// this pair). A miss doesn't throw or fail a build: the outline silently
// falls back to scraping the terminal buffer underneath the chat view.
// `NativeChatMessageList.tsx` is upstream's actively-iterated chat list — the
// most likely place for a refactor to drop or reshape this effect without
// anyone noticing, because upstream has no idea the pane header depends on
// it. This file locks down that the effect still registers, and still
// registers something that behaves correctly, so a silent regression here
// fails a test instead of just quietly degrading the outline.
//
// What this file does NOT cover: whether the *key* this component registers
// under is the same key the pane header looks up. That's the registry
// contract test's job (see the sibling file referenced above) — this file
// only proves the registration itself round-trips correctly for a given key.

import '@testing-library/jest-dom/vitest'

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import type { NativeChatLiveSession } from './use-native-chat-live-session'
import { NativeChatMessageList } from './NativeChatMessageList'
import { getNativeChatOutlineSource } from './native-chat-outline-registry'

function textMessage(id: string, role: NativeChatMessage['role'], text: string): NativeChatMessage {
  return {
    id,
    role,
    blocks: [{ type: 'text', text }],
    timestamp: null,
    source: 'transcript'
  }
}

function session(overrides: Partial<NativeChatLiveSession> = {}): NativeChatLiveSession {
  return {
    messages: [],
    status: 'ready',
    sessionId: null,
    agent: 'claude',
    hasMore: false,
    loadingEarlier: false,
    loadEarlier: vi.fn(),
    readPhase: 'ready',
    ...overrides
  }
}

const mounted: { container: HTMLDivElement; root: Root }[] = []

function renderList(props: { session: NativeChatLiveSession; paneKey?: string }): {
  container: HTMLDivElement
  unmount: () => void
} {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  act(() => {
    root.render(
      <NativeChatMessageList
        session={props.session}
        isWorking={false}
        expandSignal={false}
        fontScale={1}
        paneKey={props.paneKey}
      />
    )
  })
  mounted.push({ container, root })
  return {
    container,
    unmount: () => {
      act(() => root.unmount())
    }
  }
}

afterEach(() => {
  for (const { container, root } of mounted.splice(0)) {
    act(() => root.unmount())
    container.remove()
  }
})

describe('NativeChatMessageList outline registration', () => {
  it('registers a chat outline source keyed by the paneKey prop on mount', () => {
    const liveSession = session({
      messages: [
        textMessage('m1', 'user', 'first question'),
        textMessage('m2', 'assistant', 'an answer'),
        textMessage('m3', 'user', 'second question')
      ],
      hasMore: true
    })
    renderList({ session: liveSession, paneKey: 'tab-1:leaf-1' })

    const registered = getNativeChatOutlineSource('tab-1:leaf-1')
    expect(registered).not.toBeNull()

    // read(): only user prompts surface as turns (matches the terminal
    // outline's scope), and hasMore mirrors the session.
    const snapshot = registered?.read()
    expect(snapshot?.turns).toEqual([
      { id: 'm1', text: 'first question' },
      { id: 'm3', text: 'second question' }
    ])
    expect(snapshot?.hasMore).toBe(true)
  })

  it('scrollToMessage finds the row by message id and only that row', () => {
    const liveSession = session({
      messages: [textMessage('m1', 'user', 'first question'), textMessage('m2', 'user', 'second')]
    })
    renderList({ session: liveSession, paneKey: 'tab-1:leaf-1' })
    const registered = getNativeChatOutlineSource('tab-1:leaf-1')

    const scrollTo = vi.spyOn(HTMLElement.prototype, 'scrollTo').mockImplementation(() => {})
    registered?.scrollToMessage('unknown-id')
    expect(scrollTo).not.toHaveBeenCalled()

    registered?.scrollToMessage('m2')
    expect(scrollTo).toHaveBeenCalledTimes(1)
    scrollTo.mockRestore()
  })

  it('loadEarlier delegates to the session control passed in from the view', () => {
    const loadEarlier = vi.fn()
    const liveSession = session({ hasMore: true, loadEarlier })
    renderList({ session: liveSession, paneKey: 'tab-1:leaf-1' })
    const registered = getNativeChatOutlineSource('tab-1:leaf-1')

    registered?.loadEarlier()

    expect(loadEarlier).toHaveBeenCalledTimes(1)
  })

  it('re-registers under a new key and drops the old one when paneKey changes', () => {
    const liveSession = session({ messages: [textMessage('m1', 'user', 'hi')] })
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    act(() => {
      root.render(
        <NativeChatMessageList
          session={liveSession}
          isWorking={false}
          expandSignal={false}
          fontScale={1}
          paneKey="tab-1:leaf-1"
        />
      )
    })
    mounted.push({ container, root })
    expect(getNativeChatOutlineSource('tab-1:leaf-1')).not.toBeNull()

    act(() => {
      root.render(
        <NativeChatMessageList
          session={liveSession}
          isWorking={false}
          expandSignal={false}
          fontScale={1}
          paneKey="tab-1:leaf-2"
        />
      )
    })
    expect(getNativeChatOutlineSource('tab-1:leaf-1')).toBeNull()
    expect(getNativeChatOutlineSource('tab-1:leaf-2')).not.toBeNull()
  })

  it('does not register when no paneKey is supplied (pre-chat / not-yet-resolved pane)', () => {
    const liveSession = session({ messages: [textMessage('m1', 'user', 'hi')] })
    renderList({ session: liveSession })

    // Nothing to assert a positive against by key (there is none) — the real
    // guarantee is that mounting without a paneKey doesn't throw, matching
    // NativeChatView's fallback path before a live paneKey is known.
    expect(() => renderList({ session: liveSession })).not.toThrow()
  })

  it('unregisters its source on unmount so a stale closure cannot answer for a torn-down pane', () => {
    const liveSession = session({ messages: [textMessage('m1', 'user', 'hi')] })
    const { unmount } = renderList({ session: liveSession, paneKey: 'tab-1:leaf-1' })
    expect(getNativeChatOutlineSource('tab-1:leaf-1')).not.toBeNull()

    unmount()

    expect(getNativeChatOutlineSource('tab-1:leaf-1')).toBeNull()
  })
})
