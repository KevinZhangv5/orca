// Locates conversation turns in an agent terminal's scrollback so the view can
// jump between them. Claude Code renders inline (never the alternate screen), so
// submitted turns commit to the normal buffer behind stable column-0 marks —
// that is the only signal this needs. Scanning on demand rather than tracking
// xterm markers keeps it immune to park/restore, buffer rebuilds, and reflow.

import type { Terminal } from '@xterm/xterm'

/** Column-0 marks Claude Code writes: U+276F opens a user prompt, U+23FA an
 *  agent action (which includes tool calls, not just replies). */
export const TURN_MARK_USER = '❯'
export const TURN_MARK_AGENT = '⏺'

export type TurnMarkKind = 'user' | 'agent'

export type TerminalTurnMark = {
  /** Absolute buffer line (scrollback included) — feeds terminal.scrollToLine. */
  line: number
  kind: TurnMarkKind
  /** The line minus its mark, for the indicator caption. */
  text: string
}

// Lines are integers, so strict inequality alone keeps repeated presses moving.
const TURN_JUMP_EPSILON = 0

/** A turn mark must sit at column 0 and be followed by a space, so prose that
 *  merely contains the glyph is not mistaken for a turn boundary. */
export function classifyTurnMarkLine(line: string): TurnMarkKind | null {
  if (line.startsWith(`${TURN_MARK_USER} `)) {
    return 'user'
  }
  if (line.startsWith(`${TURN_MARK_AGENT} `)) {
    return 'agent'
  }
  return null
}

/** Every mark in the buffer (scrollback plus viewport), ascending by line. */
export function scanTerminalTurnMarks(terminal: Terminal): TerminalTurnMark[] {
  const buffer = terminal.buffer.active
  const lastLine = buffer.baseY + terminal.rows - 1
  const marks: TerminalTurnMark[] = []
  for (let line = 0; line <= lastLine; line += 1) {
    const text = buffer.getLine(line)?.translateToString(true)
    if (text === undefined) {
      continue
    }
    const kind = classifyTurnMarkLine(text)
    if (kind === null) {
      continue
    }
    marks.push({ line, kind, text: text.slice(1).trim() })
  }
  return marks
}

/** The mark a step should land on, or null at either end — jumping deliberately
 *  does not wrap, so holding the chord stops at the transcript's edge. */
export function resolveTurnJumpTarget(
  marks: readonly TerminalTurnMark[],
  currentLine: number,
  direction: 'previous' | 'next',
  kinds: readonly TurnMarkKind[]
): TerminalTurnMark | null {
  if (direction === 'previous') {
    for (let index = marks.length - 1; index >= 0; index -= 1) {
      const mark = marks[index]
      if (kinds.includes(mark.kind) && mark.line < currentLine - TURN_JUMP_EPSILON) {
        return mark
      }
    }
    return null
  }
  for (const mark of marks) {
    if (kinds.includes(mark.kind) && mark.line > currentLine + TURN_JUMP_EPSILON) {
      return mark
    }
  }
  return null
}

/** The mark the viewport is currently sitting inside — the last one at or above
 *  currentLine — or null when the viewport is still above every mark. */
export function resolveActiveTurnMark(
  marks: readonly TerminalTurnMark[],
  currentLine: number,
  kinds: readonly TurnMarkKind[]
): TerminalTurnMark | null {
  let active: TerminalTurnMark | null = null
  for (const mark of marks) {
    if (kinds.includes(mark.kind) && mark.line <= currentLine) {
      active = mark
    }
  }
  return active
}

/** 1-based position among marks of the same kind, for a "3 / 12" readout. */
export function resolveTurnOrdinal(
  marks: readonly TerminalTurnMark[],
  target: TerminalTurnMark
): { ordinal: number; total: number } {
  const sameKind = marks.filter((mark) => mark.kind === target.kind)
  return {
    ordinal: sameKind.findIndex((mark) => mark.line === target.line) + 1,
    total: sameKind.length
  }
}
