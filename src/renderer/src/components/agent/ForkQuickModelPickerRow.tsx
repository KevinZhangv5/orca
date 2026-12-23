import { cn } from '@/lib/class-names'
import { CommandOption } from '@/components/ui/command'
import type { QuickModelChoice } from './fork-model-picker-catalog'
import type { ForkModelPickerCopy } from './fork-model-picker-i18n'

function getLocalizedEffortLabel(
  value: string,
  fallback: string,
  copy: ForkModelPickerCopy
): string {
  return copy.effortLabels[value.toLowerCase()] ?? fallback
}

export type ForkQuickModelPickerRowProps = {
  choice: QuickModelChoice
  isActive: boolean
  isCurrent: boolean
  rowEffort: string | undefined
  copy: ForkModelPickerCopy
  rowRef?: React.RefObject<HTMLDivElement | null>
  onHighlight: () => void
  onSelect: () => void
  onPickEffort: (effortValue: string) => void
}

export function ForkQuickModelPickerRow({
  choice,
  isActive,
  isCurrent,
  rowEffort,
  copy,
  rowRef,
  onHighlight,
  onSelect,
  onPickEffort
}: ForkQuickModelPickerRowProps): React.JSX.Element {
  const activeEffortOption = choice.efforts.find((effort) => effort.value === rowEffort)

  return (
    <CommandOption
      ref={rowRef}
      value={choice.id}
      selected={isActive}
      selection="palette"
      onHighlight={onHighlight}
      onSelect={onSelect}
      className={cn(
        'mb-0.5 flex min-h-10 cursor-pointer items-center justify-between gap-3 rounded-lg border px-3 py-2 text-[13px] transition-colors',
        isActive
          ? 'border-border/80 bg-accent text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
          : 'border-transparent text-foreground/90 hover:bg-foreground/4'
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate font-medium">{choice.label}</span>
        {isCurrent ? (
          <span className="shrink-0 rounded-[4px] border border-border/70 bg-background/80 px-1.5 py-px text-[10.5px] leading-[14px] font-medium text-foreground/80">
            {copy.currentBadge}
          </span>
        ) : choice.isConfiguredDefault ? (
          <span className="shrink-0 rounded-[4px] bg-foreground/8 px-1.5 py-px text-[10.5px] leading-[14px] text-muted-foreground">
            {copy.defaultBadge}
          </span>
        ) : null}
      </div>

      {choice.efforts.length > 0 ? (
        isActive ? (
          <div
            className="flex shrink-0 items-center gap-1"
            onClick={(event) => event.stopPropagation()}
          >
            {choice.efforts.map((effort) => {
              const selected = effort.value === rowEffort
              return (
                <span
                  key={effort.value}
                  role="button"
                  tabIndex={-1}
                  onClick={() => onPickEffort(effort.value)}
                  className={cn(
                    'rounded-md border px-1.5 py-0.5 text-[11px] leading-[14px] transition-colors',
                    selected
                      ? 'border-foreground/25 bg-foreground/10 font-medium text-foreground'
                      : 'border-transparent text-muted-foreground hover:bg-foreground/6 hover:text-foreground'
                  )}
                >
                  {getLocalizedEffortLabel(effort.value, effort.label, copy)}
                </span>
              )
            })}
          </div>
        ) : (
          <span className="shrink-0 text-[11px] text-muted-foreground/80">
            {activeEffortOption
              ? getLocalizedEffortLabel(activeEffortOption.value, activeEffortOption.label, copy)
              : rowEffort}
          </span>
        )
      ) : null}
    </CommandOption>
  )
}
