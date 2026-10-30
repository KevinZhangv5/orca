/**
 * @vitest-environment happy-dom
 */
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Terminal } from '@xterm/xterm'
import { PaneTurnOutline } from './PaneTurnOutline'
import { registerNativeChatOutlineSource } from '../native-chat/native-chat-outline-registry'

vi.mock('@/i18n/i18n', () => ({
  translate: (_key: string, fallback: string) => fallback
}))

// Radix opens on real pointer intent; a controlled stub keeps the assertions on
// this component's scan-once-per-open behaviour rather than on hover timing.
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

const mounted: { container: HTMLDivElement; root: Root }[] = []
const unregisterCallbacks: (() => void)[] = []
// makePaneKey only accepts a UUID leaf id; anything else yields no pane key at
// all, which is its own case below.
const CHAT_LEAF_ID = '11111111-2222-4333-8444-555555555555'

function createTerminal(lines: readonly string[], rows: number): Terminal {
  const baseY = Math.max(0, lines.length - rows)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture supplies only the interface members exercised by this test.
  return {
    rows,
    buffer: {
      active: {
        baseY,
        viewportY: baseY,
        getLine: (y: number) => {
          const line = lines[y]
          return line === undefined ? undefined : { translateToString: () => line }
        }
      }
    }
  } as unknown as Terminal
}

function renderOutline(
  lines: readonly string[],
  options: { leafId?: string; isChatViewMode?: boolean } = {}
): {
  container: HTMLDivElement
  onSelectTurnLine: ReturnType<typeof vi.fn>
} {
  const onSelectTurnLine = vi.fn()
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  act(() => {
    root.render(
      <PaneTurnOutline
        terminal={createTerminal(lines, 2)}
        tabId="tab-1"
        leafId={options.leafId ?? 'not-a-uuid'}
        isChatViewMode={options.isChatViewMode ?? false}
        onSelectTurnLine={onSelectTurnLine}
      />
    )
  })
  mounted.push({ container, root })
  return { container, onSelectTurnLine }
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
  for (const unregister of unregisterCallbacks.splice(0)) {
    unregister()
  }
})

describe('PaneTurnOutline on a terminal pane', () => {
  const transcript = ['❯ first question', '⏺ Bash(ls)', '❯ second question', '⏺ done']

  it('renders the header trigger without scanning until opened', () => {
    const { container } = renderOutline(transcript)

    expect(container.querySelector('button[aria-label="Conversation outline"]')).not.toBeNull()
    expect(container.querySelector('[data-open="true"]')).toBeNull()
    expect(outlineRows(container)).toHaveLength(0)
  })

  it('lists only user prompts and marks the one under the viewport', () => {
    const { container } = renderOutline(transcript)

    openOutline(container)
    const rows = outlineRows(container)

    expect(rows.map((row) => row.textContent)).toEqual(['1first question', '2second question'])
    expect(rows[0].dataset.current).toBeUndefined()
    expect(rows[1].dataset.current).toBe('true')
  })

  it('reports the buffer line of the clicked turn', () => {
    const { container, onSelectTurnLine } = renderOutline(transcript)

    openOutline(container)
    act(() => outlineRows(container)[0]?.click())

    expect(onSelectTurnLine).toHaveBeenCalledWith(expect.anything(), 0)
    expect(container.querySelector('[data-open="true"]')).toBeNull()
    expect(outlineRows(container)).toHaveLength(0)
  })

  it('shows the empty state when the buffer holds no turns', () => {
    const { container } = renderOutline(['$ ls', 'README.md'])

    openOutline(container)

    expect(outlineRows(container)).toHaveLength(0)
    expect(container.textContent).toContain('No conversation turns yet')
  })
})

describe('PaneTurnOutline on a chat pane', () => {
  // Terminal scrollback stays populated behind the chat view — these are the
  // rows the pre-fix outline listed and uselessly scrolled to.
  const terminalLines = ['❯ terminal question', '⏺ done']

  function registerChat(source: {
    turns: { id: string; text: string }[]
    hasMore?: boolean
    scrollToMessage?: (id: string) => void
    loadEarlier?: () => void
  }): void {
    unregisterCallbacks.push(
      registerNativeChatOutlineSource(`tab-1:${CHAT_LEAF_ID}`, {
        read: () => ({ turns: source.turns, hasMore: source.hasMore ?? false }),
        scrollToMessage: source.scrollToMessage ?? vi.fn(),
        loadEarlier: source.loadEarlier ?? vi.fn()
      })
    )
  }

  it('lists the transcript turns instead of the scrollback', () => {
    registerChat({ turns: [{ id: 'm1', text: 'chat question' }] })
    const { container } = renderOutline(terminalLines, {
      leafId: CHAT_LEAF_ID,
      isChatViewMode: true
    })

    openOutline(container)

    expect(outlineRows(container).map((row) => row.textContent)).toEqual(['1chat question'])
  })

  it('scrolls the transcript rather than the hidden terminal', () => {
    const scrollToMessage = vi.fn()
    registerChat({ turns: [{ id: 'm1', text: 'chat question' }], scrollToMessage })
    const { container, onSelectTurnLine } = renderOutline(terminalLines, {
      leafId: CHAT_LEAF_ID,
      isChatViewMode: true
    })

    openOutline(container)
    act(() => outlineRows(container)[0]?.click())

    expect(scrollToMessage).toHaveBeenCalledWith('m1')
    expect(onSelectTurnLine).not.toHaveBeenCalled()
  })

  it('offers to page in older history when the transcript is partial', () => {
    const loadEarlier = vi.fn()
    registerChat({ turns: [{ id: 'm2', text: 'later question' }], hasMore: true, loadEarlier })
    const { container } = renderOutline(terminalLines, {
      leafId: CHAT_LEAF_ID,
      isChatViewMode: true
    })

    openOutline(container)
    const [earlierRow] = outlineRows(container)

    expect(earlierRow.textContent).toBe('Load earlier turns')
    act(() => earlierRow.click())
    expect(loadEarlier).toHaveBeenCalledTimes(1)
  })

  it('falls back to the scrollback until the transcript registers', () => {
    const { container } = renderOutline(terminalLines, {
      leafId: CHAT_LEAF_ID,
      isChatViewMode: true
    })

    openOutline(container)

    expect(outlineRows(container).map((row) => row.textContent)).toEqual(['1terminal question'])
  })

  it('renders instead of throwing when the leaf id makes no pane key', () => {
    // makePaneKey throws on a non-UUID leaf; inside the pane header that would
    // take the whole header down rather than just losing the chat source.
    registerChat({ turns: [{ id: 'm1', text: 'chat question' }] })
    const { container } = renderOutline(terminalLines, {
      leafId: 'legacy-leaf',
      isChatViewMode: true
    })

    openOutline(container)

    expect(outlineRows(container).map((row) => row.textContent)).toEqual(['1terminal question'])
  })
})
