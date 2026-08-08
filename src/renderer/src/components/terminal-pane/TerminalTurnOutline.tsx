// Header affordance that lists the prompts already committed to this pane's
// scrollback so a reader can jump straight back to one.

import { useCallback, useState } from 'react'
import { ListTree } from 'lucide-react'
import type { Terminal } from '@xterm/xterm'
import { Button } from '@/components/ui/button'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card'
import { translate } from '@/i18n/i18n'
import { cn } from '@/lib/utils'
import {
  resolveActiveTurnMark,
  scanTerminalTurnMarks,
  type TerminalTurnMark,
  type TurnMarkKind
} from './terminal-turn-scan'

// Agent marks also cover tool-call lines, which would bury the prompts this
// outline exists to surface. Kept as a list so replies can be opted back in.
const OUTLINE_KINDS: readonly TurnMarkKind[] = ['user']

export function TerminalTurnOutline({
  terminal,
  onSelectLine
}: {
  terminal: Terminal
  onSelectLine: (line: number) => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [marks, setMarks] = useState<readonly TerminalTurnMark[]>([])
  const [activeLine, setActiveLine] = useState<number | null>(null)

  const handleOpenChange = useCallback(
    (nextOpen: boolean): void => {
      setOpen(nextOpen)
      if (!nextOpen) {
        setMarks([])
        setActiveLine(null)
        return
      }
      // Scan once per open: terminal output is far too chatty to track live.
      const scanned = scanTerminalTurnMarks(terminal).filter((mark) =>
        OUTLINE_KINDS.includes(mark.kind)
      )
      setMarks(scanned)
      setActiveLine(
        resolveActiveTurnMark(scanned, terminal.buffer.active.viewportY, OUTLINE_KINDS)?.line ??
          null
      )
    },
    [terminal]
  )

  const label = translate('components.terminalTurnOutline.label', 'Conversation outline')

  return (
    <HoverCard open={open} onOpenChange={handleOpenChange} openDelay={150} closeDelay={100}>
      <HoverCardTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          // Same class as split so it shares the hover/active reveal and sits as
          // a peer in the header button cluster.
          className="pane-title-split-trigger"
          aria-label={label}
          onClick={(event) => event.stopPropagation()}
        >
          <ListTree className="size-3" />
        </Button>
      </HoverCardTrigger>
      <HoverCardContent side="bottom" align="end" sideOffset={4} className="w-80 p-1">
        {marks.length === 0 ? (
          <p className="px-2 py-1.5 text-xs text-muted-foreground">
            {translate('components.terminalTurnOutline.empty', 'No conversation turns yet')}
          </p>
        ) : (
          <div className="scrollbar-sleek max-h-80 overflow-y-auto">
            {marks.map((mark, index) => (
              <button
                key={mark.line}
                type="button"
                data-current={mark.line === activeLine ? 'true' : undefined}
                className={cn(
                  'flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs hover:bg-accent hover:text-accent-foreground',
                  mark.line === activeLine && 'bg-accent text-accent-foreground'
                )}
                onClick={(event) => {
                  event.stopPropagation()
                  handleOpenChange(false)
                  onSelectLine(mark.line)
                }}
              >
                <span className="shrink-0 tabular-nums text-muted-foreground">{index + 1}</span>
                <span className="truncate">{mark.text}</span>
              </button>
            ))}
          </div>
        )}
      </HoverCardContent>
    </HoverCard>
  )
}
