// Header affordance that lists the prompts already committed to this pane so a
// reader can jump straight back to one. The pane supplies where the entries come
// from and what a click does: scrollback + scrollToLine on a terminal, the
// transcript + a message scroll in chat mode.

import { useCallback, useState } from 'react'
import { ListTree } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

export type TerminalTurnOutlineEntry = {
  /** Opaque to this component — whatever `onSelect` needs to land the jump. */
  id: string
  text: string
}

export type TerminalTurnOutlineSnapshot = {
  entries: readonly TerminalTurnOutlineEntry[]
  /** The entry the viewport currently sits on, highlighted in the list. */
  activeId: string | null
  /** Older history exists but isn't loaded, so the list is knowingly partial. */
  hasMore?: boolean
}

export function TerminalTurnOutline({
  read,
  onSelect,
  onLoadEarlier
}: {
  /** Called once per open — a live subscription would be far too chatty. */
  read: () => TerminalTurnOutlineSnapshot
  onSelect: (id: string) => void
  onLoadEarlier?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [snapshot, setSnapshot] = useState<TerminalTurnOutlineSnapshot>({
    entries: [],
    activeId: null
  })

  const handleOpenChange = useCallback(
    (nextOpen: boolean): void => {
      setOpen(nextOpen)
      setSnapshot(nextOpen ? read() : { entries: [], activeId: null })
    },
    [read]
  )

  const label = t('components.terminalTurnOutline.label', 'Conversation outline')

  return (
    <HoverCard open={open} onOpenChange={handleOpenChange} openDelay={150} closeDelay={100}>
      <HoverCardTrigger asChild>
        <span className="pane-title-split-trigger">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            // Same class as split so it shares the hover/active reveal and sits as
            // a peer in the header button cluster.
            aria-label={label}
            onClick={(event) => event.stopPropagation()}
          >
            <ListTree className="size-3" />
          </Button>
        </span>
      </HoverCardTrigger>
      <HoverCardContent side="bottom" align="end" sideOffset={4} variant="conversation-outline">
        {snapshot.entries.length === 0 && !snapshot.hasMore ? (
          <p className="px-2 py-1.5 text-xs text-muted-foreground">
            {t('components.terminalTurnOutline.empty', 'No conversation turns yet')}
          </p>
        ) : (
          <div className="scrollbar-sleek max-h-80 overflow-y-auto">
            {snapshot.hasMore && onLoadEarlier ? (
              <button
                type="button"
                className="w-full rounded-sm px-2 py-1.5 text-left text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                onClick={(event) => {
                  event.stopPropagation()
                  onLoadEarlier()
                  // Re-read rather than close: the page lands asynchronously, and
                  // reopening is what surfaces the longer list.
                  setSnapshot(read())
                }}
              >
                {t('components.terminalTurnOutline.loadEarlier', 'Load earlier turns')}
              </button>
            ) : null}
            {snapshot.entries.map((entry, index) => (
              <button
                key={entry.id}
                type="button"
                data-current={entry.id === snapshot.activeId ? 'true' : undefined}
                className={cn(
                  'flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs hover:bg-accent hover:text-accent-foreground',
                  entry.id === snapshot.activeId && 'bg-accent text-accent-foreground'
                )}
                onClick={(event) => {
                  event.stopPropagation()
                  handleOpenChange(false)
                  onSelect(entry.id)
                }}
              >
                <span className="shrink-0 tabular-nums text-muted-foreground">{index + 1}</span>
                <span className="truncate">{entry.text}</span>
              </button>
            ))}
          </div>
        )}
      </HoverCardContent>
    </HoverCard>
  )
}
