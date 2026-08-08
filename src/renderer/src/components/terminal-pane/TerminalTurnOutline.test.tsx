/**
 * @vitest-environment happy-dom
 */
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Terminal } from '@xterm/xterm'
import { TerminalTurnOutline } from './TerminalTurnOutline'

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

function createTerminal(lines: readonly string[], rows: number): Terminal {
  const baseY = Math.max(0, lines.length - rows)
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

function renderOutline(lines: readonly string[]): {
  container: HTMLDivElement
  onSelectLine: ReturnType<typeof vi.fn>
} {
  const onSelectLine = vi.fn()
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  act(() => {
    root.render(
      <TerminalTurnOutline
        terminal={createTerminal(lines, 2)}
        onSelectLine={onSelectLine as (line: number) => void}
      />
    )
  })
  mounted.push({ container, root })
  return { container, onSelectLine }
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

describe('TerminalTurnOutline', () => {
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
    const { container, onSelectLine } = renderOutline(transcript)

    openOutline(container)
    act(() => outlineRows(container)[0]?.click())

    expect(onSelectLine).toHaveBeenCalledWith(0)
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
