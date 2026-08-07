import { useCallback, useEffect, useRef, useState } from 'react'
import type { Terminal } from '@xterm/xterm'
import {
  resolveTurnJumpTarget,
  resolveTurnOrdinal,
  scanTerminalTurnMarks,
  type TurnMarkKind
} from './terminal-turn-scan'

const TURN_JUMP_INDICATOR_MS = 1500

// Tool-call lines carry the agent mark too, so stepping through those would
// park the viewport on noise. Prompts are what a reader scans back for.
const TURN_JUMP_KINDS: readonly TurnMarkKind[] = ['user']

export type TerminalTurnJumpIndicator = {
  kind: TurnMarkKind
  direction: 'previous' | 'next'
  ordinal: number
  total: number
  text: string
  /** Bumped per jump so the view can restart its fade timer on a repeat. */
  nonce: number
}

/** Steps the active terminal between conversation turns and surfaces a
 *  self-dismissing readout of where the jump landed. A terminal with no marks
 *  (plain shell, or an agent whose UI we don't recognize) simply never moves. */
export function useTerminalTurnJump(): {
  indicator: TerminalTurnJumpIndicator | null
  jump: (terminal: Terminal, direction: 'previous' | 'next') => void
} {
  const [indicator, setIndicator] = useState<TerminalTurnJumpIndicator | null>(null)
  const nonceRef = useRef(0)
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearHideTimer = useCallback((): void => {
    if (hideTimerRef.current !== null) {
      clearTimeout(hideTimerRef.current)
      hideTimerRef.current = null
    }
  }, [])

  useEffect(() => clearHideTimer, [clearHideTimer])

  const jump = useCallback(
    (terminal: Terminal, direction: 'previous' | 'next'): void => {
      const marks = scanTerminalTurnMarks(terminal)
      const target = resolveTurnJumpTarget(
        marks,
        terminal.buffer.active.viewportY,
        direction,
        TURN_JUMP_KINDS
      )
      if (!target) {
        return
      }
      terminal.scrollToLine(target.line)
      const { ordinal, total } = resolveTurnOrdinal(marks, target)
      nonceRef.current += 1
      clearHideTimer()
      setIndicator({
        kind: target.kind,
        direction,
        ordinal,
        total,
        text: target.text,
        nonce: nonceRef.current
      })
      hideTimerRef.current = setTimeout(() => {
        hideTimerRef.current = null
        setIndicator(null)
      }, TURN_JUMP_INDICATOR_MS)
    },
    [clearHideTimer]
  )

  return { indicator, jump }
}
