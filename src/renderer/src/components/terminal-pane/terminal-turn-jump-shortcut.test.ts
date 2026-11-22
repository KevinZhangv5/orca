// The turn-jump chord sits next to two chords it must not disturb: bare Cmd+↑/↓
// scrolls the viewport, and bare Alt+↑/↓ belongs to the shell. Pinning all three
// together keeps a future keybinding edit from silently stealing one.
import { describe, expect, it } from 'vitest'
import {
  resolveTerminalShortcutAction,
  type TerminalShortcutEvent
} from './input/keyboard/terminal-shortcut-policy'

function event(overrides: Partial<TerminalShortcutEvent>): TerminalShortcutEvent {
  return {
    key: '',
    code: '',
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    ...overrides
  }
}

const arrowUp = { key: 'ArrowUp', code: 'ArrowUp' }
const arrowDown = { key: 'ArrowDown', code: 'ArrowDown' }

describe('terminal turn-jump chord', () => {
  it('resolves Cmd+Alt+Arrow on macOS', () => {
    expect(
      resolveTerminalShortcutAction(event({ ...arrowUp, metaKey: true, altKey: true }), true)
    ).toEqual({ type: 'jumpTurn', direction: 'previous' })
    expect(
      resolveTerminalShortcutAction(event({ ...arrowDown, metaKey: true, altKey: true }), true)
    ).toEqual({ type: 'jumpTurn', direction: 'next' })
  })

  it('resolves Ctrl+Alt+Arrow off macOS', () => {
    expect(
      resolveTerminalShortcutAction(event({ ...arrowUp, ctrlKey: true, altKey: true }), false)
    ).toEqual({ type: 'jumpTurn', direction: 'previous' })
    expect(
      resolveTerminalShortcutAction(event({ ...arrowDown, ctrlKey: true, altKey: true }), false)
    ).toEqual({ type: 'jumpTurn', direction: 'next' })
  })

  it('leaves bare Cmd+Arrow scrolling the viewport on macOS', () => {
    expect(resolveTerminalShortcutAction(event({ ...arrowUp, metaKey: true }), true)).toEqual({
      type: 'scrollViewport',
      position: 'top'
    })
    expect(resolveTerminalShortcutAction(event({ ...arrowDown, metaKey: true }), true)).toEqual({
      type: 'scrollViewport',
      position: 'bottom'
    })
  })

  it('does not claim the chord without the primary modifier', () => {
    expect(resolveTerminalShortcutAction(event({ ...arrowUp, altKey: true }), true)).not.toEqual({
      type: 'jumpTurn',
      direction: 'previous'
    })
    expect(resolveTerminalShortcutAction(event({ ...arrowDown, altKey: true }), false)).not.toEqual(
      {
        type: 'jumpTurn',
        direction: 'next'
      }
    )
  })

  it('ignores key repeat so a held chord does not race through the transcript', () => {
    expect(
      resolveTerminalShortcutAction(
        event({ ...arrowUp, metaKey: true, altKey: true, repeat: true }),
        true
      )
    ).not.toEqual({ type: 'jumpTurn', direction: 'previous' })
  })
})
