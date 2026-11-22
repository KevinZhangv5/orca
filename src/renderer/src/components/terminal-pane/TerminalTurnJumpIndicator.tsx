import { ArrowDown, ArrowUp } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import type { TerminalTurnJumpIndicator as TerminalTurnJumpIndicatorState } from './use-terminal-turn-jump'

/** Floating "jumped to turn N/M" toast; the hook clears `indicator` after 1.5s (no exit animation needed). */
export function TerminalTurnJumpIndicator({
  indicator
}: {
  indicator: TerminalTurnJumpIndicatorState | null
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!indicator) {
    return null
  }

  const Icon = indicator.direction === 'previous' ? ArrowUp : ArrowDown
  const directionLabel =
    indicator.direction === 'previous'
      ? t(
          'auto.components.terminal.pane.TerminalTurnJumpIndicator.4009efeddd',
          'Jumped to previous prompt'
        )
      : t(
          'auto.components.terminal.pane.TerminalTurnJumpIndicator.0b6d4a2548',
          'Jumped to next prompt'
        )

  return (
    <div
      aria-live="polite"
      // Why: cleared of the 24px pane title bar so the readout never overlaps the
      // header's outline/split/close cluster.
      className="pointer-events-none absolute top-8 right-2 z-20 flex items-center gap-1.5 rounded-md border border-border bg-card/90 px-2.5 py-1 text-xs text-muted-foreground shadow-sm backdrop-blur transition-opacity"
    >
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="sr-only">{directionLabel}</span>
      <span className="max-w-[280px] truncate">{indicator.text}</span>
      <span className="shrink-0 tabular-nums">
        {indicator.ordinal} / {indicator.total}
      </span>
    </div>
  )
}
