// @vitest-environment happy-dom
//
// Why this file exists: PaneTurnOutline (pane header, this directory) and
// NativeChatMessageList (chat transcript, ../native-chat) are two portals
// with no common React ancestor. The only thing connecting them is a string
// key — a `Map<paneKey, source>` in native-chat-outline-registry.ts. Each
// side computes that key independently:
//   - registration: TerminalPane.tsx:3162 calls makePaneKey(tabId,
//     chatPane.leafId) and threads it down to NativeChatMessageList's
//     `paneKey` prop (a straight passthrough — see NativeChatView.tsx:83,
//     native-chat-pane-resolution.ts:58, NativeChatMessageList.tsx:416).
//   - lookup: PaneTurnOutline.tsx's paneKeyOrNull(tabId, leafId) calls the
//     same makePaneKey, fed by TerminalPaneHeaderOverlay.tsx:257-258.
// TypeScript cannot check that these two independently-computed strings
// agree — `getNativeChatOutlineSource` takes a bare `string`. And a mismatch
// does not throw or fail a build: the header silently falls back to reading
// the terminal scrollback underneath the chat view (see
// terminal-turn-outline-sources.ts / PaneTurnOutline.tsx's chatSource
// fallback), which just shows the wrong content or scrolls the wrong thing.
//
// This test proves the round trip by *rendering both real components* and
// letting each compute its own half of the key from the same (tabId, leafId)
// inputs via the shared `makePaneKey` — no hand-typed key literal appears in
// this file. Contrast this with PaneTurnOutline.test.tsx's `registerChat`
// helper, which hand-builds `` `tab-1:${CHAT_LEAF_ID}` `` for both the
// registration and the render props: that construction keeps both sides in
// sync by test-author fiat and cannot detect either side's key computation
// diverging from the other's.
//
// What this test does NOT cover:
//   1. Whether TerminalPane.tsx itself feeds the *same* leafId to both call
//      sites in production. The registration side there uses chatPane.leafId
//      (from the independent `chatLeafId` piece of state) and the lookup
//      side uses activePane.leafId; they only agree when
//      `activePaneIsChatLeaf` holds (TerminalPane.tsx:2991-2993,
//      isActivePane gate at TerminalPaneHeaderOverlay.tsx:131/254). Proving
//      that invariant requires rendering TerminalPane.tsx as a whole
//      (several thousand lines, no existing test does this) — out of scope
//      here; deliberately not attempted.
//   2. A change to makePaneKey's own implementation. Both sides call the
//      literal same imported function, so if its output format changes,
//      both sides change together and this test keeps passing — it locks
//      the *registration/lookup wiring*, not the key format itself.

import '@testing-library/jest-dom/vitest'

import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Terminal } from '@xterm/xterm'
import { makePaneKey } from '../../../../shared/stable-pane-id'
import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import { PaneTurnOutline } from './PaneTurnOutline'
import { NativeChatMessageList } from '../native-chat/NativeChatMessageList'
import type { NativeChatLiveSession } from '../native-chat/use-native-chat-live-session'

vi.mock('@/i18n/i18n', () => ({
  translate: (_key: string, fallback: string) => fallback
}))

// Same controlled stub as PaneTurnOutline.test.tsx: Radix's real HoverCard
// opens on pointer intent, which this test doesn't drive — a plain toggle
// keeps the assertions on outline content, not on hover timing.
vi.mock('@/components/ui/hover-card', () => ({
  HoverCard: ({
    children,
    open,
    onOpenChange
  }: {
    children?: ReactNode
    open?: boolean
    onOpenChange?: (open: boolean) => void
  }) => (
    <div data-open={open ? 'true' : 'false'}>
      <button type="button" data-testid="toggle" onClick={() => onOpenChange?.(!open)} />
      {children}
    </div>
  ),
  HoverCardTrigger: ({ children }: { children?: ReactNode }) => children,
  HoverCardContent: ({ children }: { children?: ReactNode }) => (
    <div data-testid="outline-content">{children}</div>
  )
}))

const TAB_ID = 'tab-1'
// makePaneKey rejects a non-UUID leaf id.
const LEAF_ID = '11111111-2222-4333-8444-555555555555'
const OTHER_LEAF_ID = '99999999-8888-4777-8666-555555555555'

function createTerminal(lines: readonly string[]): Terminal {
  return {
    rows: 2,
    buffer: {
      active: {
        baseY: Math.max(0, lines.length - 2),
        viewportY: Math.max(0, lines.length - 2),
        getLine: (y: number) => {
          const line = lines[y]
          return line === undefined ? undefined : { translateToString: () => line }
        }
      }
    }
  } as unknown as Terminal
}

function chatMessage(id: string, text: string): NativeChatMessage {
  return {
    id,
    role: 'user',
    blocks: [{ type: 'text', text }],
    timestamp: null,
    source: 'transcript'
  }
}

function chatSession(messages: NativeChatMessage[]): NativeChatLiveSession {
  return {
    messages,
    status: 'ready',
    sessionId: null,
    agent: 'claude',
    hasMore: false,
    loadingEarlier: false,
    loadEarlier: vi.fn(),
    readPhase: 'ready'
  }
}

const mounted: { container: HTMLDivElement; root: Root }[] = []

// Registration side: real NativeChatMessageList, fed the paneKey the way
// TerminalPane.tsx computes it for the chat pane — makePaneKey(tabId,
// leafId), never a literal.
function mountChatTranscript(tabId: string, leafId: string, text: string): void {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  act(() => {
    root.render(
      <NativeChatMessageList
        session={chatSession([chatMessage('m1', text)])}
        isWorking={false}
        expandSignal={false}
        fontScale={1}
        paneKey={makePaneKey(tabId, leafId)}
      />
    )
  })
  mounted.push({ container, root })
}

// Lookup side: real PaneTurnOutline, given the raw (tabId, leafId) pair the
// same way TerminalPaneHeaderOverlay passes them through untransformed. It
// computes its own key internally via paneKeyOrNull -> makePaneKey.
function mountOutline(
  tabId: string,
  leafId: string,
  terminalLines: readonly string[]
): HTMLDivElement {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  act(() => {
    root.render(
      <PaneTurnOutline
        terminal={createTerminal(terminalLines)}
        tabId={tabId}
        leafId={leafId}
        isChatViewMode
      />
    )
  })
  mounted.push({ container, root })
  return container
}

function openOutline(container: HTMLDivElement): void {
  const toggle = container.querySelector<HTMLButtonElement>('button[data-testid="toggle"]')
  act(() => toggle?.click())
}

function outlineRows(container: HTMLDivElement): HTMLButtonElement[] {
  return [
    ...container.querySelectorAll<HTMLButtonElement>('[data-testid="outline-content"] button')
  ]
}

afterEach(() => {
  for (const { container, root } of mounted.splice(0)) {
    act(() => root.unmount())
    container.remove()
  }
})

describe('native chat outline registration/lookup paneKey contract', () => {
  it('connects the two independently-computed keys through the shared registry', () => {
    mountChatTranscript(TAB_ID, LEAF_ID, 'chat question')
    const outlineContainer = mountOutline(TAB_ID, LEAF_ID, ['❯ terminal question'])

    openOutline(outlineContainer)

    // Seeing the chat text (not the terminal scrollback text) is only
    // possible if the registration-side key and the lookup-side key, each
    // computed from scratch by its own component, landed on the same
    // registry entry.
    expect(outlineRows(outlineContainer).map((row) => row.textContent)).toEqual(['1chat question'])
  })

  it('falls back to the terminal when the two sides are keyed to different leaves', () => {
    // Sanity check for the positive case above: if the pane header is asking
    // about a different leaf than the one the transcript registered under,
    // the keys must NOT collide, and the outline must show the terminal
    // fallback, not silently reuse the other pane's transcript.
    mountChatTranscript(TAB_ID, LEAF_ID, 'chat question')
    const outlineContainer = mountOutline(TAB_ID, OTHER_LEAF_ID, ['❯ terminal question'])

    openOutline(outlineContainer)

    expect(outlineRows(outlineContainer).map((row) => row.textContent)).toEqual([
      '1terminal question'
    ])
  })
})
