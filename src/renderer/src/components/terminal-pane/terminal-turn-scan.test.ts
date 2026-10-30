import { describe, expect, it } from 'vitest'
import type { Terminal } from '@xterm/xterm'
import {
  classifyTurnMarkLine,
  resolveActiveTurnMark,
  resolveTurnJumpTarget,
  resolveTurnOrdinal,
  scanTerminalTurnMarks,
  type TerminalTurnMark
} from './terminal-turn-scan'

function createTerminal(lines: readonly (string | undefined)[], rows: number): Terminal {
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

function mark(line: number, kind: TerminalTurnMark['kind'], text = 'x'): TerminalTurnMark {
  return { line, kind, text }
}

describe('classifyTurnMarkLine', () => {
  it('classifies user and agent markers at column 0', () => {
    expect(classifyTurnMarkLine('❯ foo')).toBe('user')
    expect(classifyTurnMarkLine('⏺ bar')).toBe('agent')
  })

  it('rejects non-marker, indented, spaceless, empty and mid-line markers', () => {
    expect(classifyTurnMarkLine('✻ Cogitated for 2s')).toBeNull()
    expect(classifyTurnMarkLine('  ❯ x')).toBeNull()
    expect(classifyTurnMarkLine('❯foo')).toBeNull()
    expect(classifyTurnMarkLine('')).toBeNull()
    expect(classifyTurnMarkLine('run git log ❯ x')).toBeNull()
  })
})

describe('scanTerminalTurnMarks', () => {
  it('collects scrollback and viewport marks with absolute line numbers', () => {
    const terminal = createTerminal(
      [
        '❯ reply with ZULU1 only',
        '  Thought for 2s (ctrl+o to expand)',
        '⏺ ZULU1',
        '✻ Cogitated for 2s',
        '❯ reply with ZULU2 only',
        '⏺ ZULU2'
      ],
      2
    )

    expect(scanTerminalTurnMarks(terminal)).toEqual([
      { line: 0, kind: 'user', text: 'reply with ZULU1 only' },
      { line: 2, kind: 'agent', text: 'ZULU1' },
      { line: 4, kind: 'user', text: 'reply with ZULU2 only' },
      { line: 5, kind: 'agent', text: 'ZULU2' }
    ])
  })

  it('skips lines the buffer cannot resolve', () => {
    const terminal = createTerminal(['❯ first', undefined, '⏺ second', undefined], 3)

    expect(scanTerminalTurnMarks(terminal)).toEqual([
      { line: 0, kind: 'user', text: 'first' },
      { line: 2, kind: 'agent', text: 'second' }
    ])
  })
})

describe('resolveTurnJumpTarget', () => {
  const marks = [mark(2, 'user', 'a'), mark(5, 'agent', 'b'), mark(9, 'user', 'c')]

  it('walks backwards and forwards from the viewport line', () => {
    expect(resolveTurnJumpTarget(marks, 7, 'previous', ['user', 'agent'])).toEqual(
      mark(5, 'agent', 'b')
    )
    expect(resolveTurnJumpTarget(marks, 7, 'next', ['user', 'agent'])).toEqual(mark(9, 'user', 'c'))
  })

  it('never resolves the mark sitting on the current line', () => {
    expect(resolveTurnJumpTarget(marks, 5, 'previous', ['user', 'agent'])).toEqual(
      mark(2, 'user', 'a')
    )
    expect(resolveTurnJumpTarget(marks, 5, 'next', ['user', 'agent'])).toEqual(mark(9, 'user', 'c'))
  })

  it('returns null at both ends instead of wrapping', () => {
    expect(resolveTurnJumpTarget(marks, 0, 'previous', ['user', 'agent'])).toBeNull()
    expect(resolveTurnJumpTarget(marks, 9, 'next', ['user', 'agent'])).toBeNull()
    expect(resolveTurnJumpTarget([], 3, 'next', ['user'])).toBeNull()
  })

  it('honours the kind filter', () => {
    expect(resolveTurnJumpTarget(marks, 7, 'previous', ['user'])).toEqual(mark(2, 'user', 'a'))
    expect(resolveTurnJumpTarget(marks, 2, 'next', ['agent'])).toEqual(mark(5, 'agent', 'b'))
    expect(resolveTurnJumpTarget(marks, 6, 'next', ['agent'])).toBeNull()
  })
})

describe('resolveActiveTurnMark', () => {
  const marks = [mark(2, 'user', 'a'), mark(5, 'agent', 'b'), mark(9, 'user', 'c')]

  it('resolves the mark under the viewport and the one above it', () => {
    expect(resolveActiveTurnMark(marks, 9, ['user'])).toEqual(mark(9, 'user', 'c'))
    expect(resolveActiveTurnMark(marks, 7, ['user'])).toEqual(mark(2, 'user', 'a'))
  })

  it('returns null above the first matching mark', () => {
    expect(resolveActiveTurnMark(marks, 1, ['user'])).toBeNull()
    expect(resolveActiveTurnMark([], 4, ['user'])).toBeNull()
  })

  it('honours the kind filter', () => {
    expect(resolveActiveTurnMark(marks, 7, ['agent'])).toEqual(mark(5, 'agent', 'b'))
    expect(resolveActiveTurnMark(marks, 4, ['agent'])).toBeNull()
  })

  it('keeps scanning past marks of other kinds', () => {
    expect(resolveActiveTurnMark(marks, 12, ['user'])).toEqual(mark(9, 'user', 'c'))
  })
})

describe('resolveTurnOrdinal', () => {
  const marks = [
    mark(1, 'user'),
    mark(3, 'agent'),
    mark(6, 'user'),
    mark(8, 'agent'),
    mark(11, 'user')
  ]

  it('numbers a target only among marks of its own kind', () => {
    expect(resolveTurnOrdinal(marks, mark(6, 'user'))).toEqual({ ordinal: 2, total: 3 })
    expect(resolveTurnOrdinal(marks, mark(8, 'agent'))).toEqual({ ordinal: 2, total: 2 })
    expect(resolveTurnOrdinal(marks, mark(11, 'user'))).toEqual({ ordinal: 3, total: 3 })
  })
})
