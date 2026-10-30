// @vitest-environment happy-dom
// Render the transcript and header together to verify their independently derived pane keys agree.

import '@testing-library/jest-dom/vitest'

import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterAll, beforeAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { Terminal } from '@xterm/xterm'
import type * as I18nModule from '@/i18n/i18n'
import { makePaneKey } from '../../../../shared/stable-pane-id'
import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import { PaneTurnOutline } from './PaneTurnOutline'
import { NativeChatMessageList } from '../native-chat/NativeChatMessageList'
import { installNativeChatMessageListTestViewport } from '../native-chat/native-chat-message-list-test-viewport'
import { TooltipProvider } from '@/components/ui/tooltip'
let restoreViewport = () => {}
beforeAll(() => {
  restoreViewport = installNativeChatMessageListTestViewport()
})
afterAll(() => restoreViewport())
import type { NativeChatLiveSession } from '../native-chat/use-native-chat-live-session'

vi.mock('@/i18n/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof I18nModule>()),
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
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture supplies only the interface members exercised by this test.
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
    olderHistoryGeneration: 0,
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
      <TooltipProvider>
        <NativeChatMessageList
          session={chatSession([chatMessage('m1', text)])}
          isWorking={false}
          expandSignal={false}
          paneKey={makePaneKey(tabId, leafId)}
        />
      </TooltipProvider>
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
