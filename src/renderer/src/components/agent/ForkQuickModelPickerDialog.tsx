import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Search } from 'lucide-react'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { cn } from '@/lib/class-names'
import { useAgentSettingsModelCatalog } from './launch-settings/use-agent-settings-model-catalog'
import {
  buildQuickModelChoices,
  type QuickModelChoice,
  type QuickModelSelection
} from './fork-model-picker-catalog'
import {
  normalizeModelFrequencyKey,
  readModelUsageMap,
  recordModelUsage
} from './fork-model-usage-frequency'

export type ForkQuickModelPickerDialogProps = {
  open: boolean
  agent: TuiAgent
  target: RuntimeClientTarget | null
  title: string
  subtitle?: string
  currentModelHint?: string
  confirmLabel?: string
  onConfirm: (selection: QuickModelSelection, choice: QuickModelChoice) => void
  onCancel: () => void
}

function matchesCurrentModel(
  agent: TuiAgent,
  choice: QuickModelChoice,
  currentModelHint?: string
): boolean {
  if (!currentModelHint) {
    return false
  }
  const normalizedHint = normalizeModelFrequencyKey(agent, currentModelHint).toLowerCase()
  return (
    choice.frequencyKey.toLowerCase() === normalizedHint ||
    choice.id.toLowerCase() === currentModelHint.toLowerCase() ||
    choice.label.toLowerCase() === currentModelHint.toLowerCase()
  )
}

function confirmChoiceSelection(
  agent: TuiAgent,
  choice: QuickModelChoice,
  selectedEffort: string | undefined,
  onConfirm: (selection: QuickModelSelection, choice: QuickModelChoice) => void
): void {
  recordModelUsage(agent, choice.frequencyKey)
  const resolvedModelId = (selectedEffort && choice.slugByEffort?.[selectedEffort]) || choice.id
  onConfirm(
    {
      modelId: resolvedModelId,
      modelLabel: choice.label,
      frequencyKey: choice.frequencyKey,
      ...(selectedEffort ? { effort: selectedEffort } : {})
    },
    choice
  )
}

export function ForkQuickModelPickerDialog(
  props: ForkQuickModelPickerDialogProps
): React.JSX.Element | null {
  if (!props.open || typeof document === 'undefined') {
    return null
  }
  return <ForkQuickModelPickerDialogBody key={props.agent} {...props} />
}

function ForkQuickModelPickerDialogBody({
  open,
  agent,
  target,
  title,
  subtitle,
  currentModelHint,
  confirmLabel = 'Confirm',
  onConfirm,
  onCancel
}: ForkQuickModelPickerDialogProps): React.JSX.Element {
  const { catalog, usesSeedModels } = useAgentSettingsModelCatalog(agent, open ? target : null)
  const [filter, setFilter] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [selectedEffort, setSelectedEffort] = useState<string | undefined>(undefined)
  const activeRowRef = useRef<HTMLButtonElement | null>(null)

  const usageMap = useMemo(() => (open ? readModelUsageMap(agent) : {}), [agent, open])

  const allChoices = useMemo(
    () => (open ? buildQuickModelChoices({ agent, catalog, usageMap }) : []),
    [agent, catalog, open, usageMap]
  )

  const filteredChoices = useMemo(() => {
    const query = filter.trim().toLowerCase()
    if (!query) {
      return allChoices
    }
    return allChoices.filter(
      (choice) =>
        choice.label.toLowerCase().includes(query) ||
        choice.id.toLowerCase().includes(query) ||
        choice.frequencyKey.toLowerCase().includes(query)
    )
  }, [allChoices, filter])

  const safeActiveIndex =
    filteredChoices.length > 0 ? Math.min(activeIndex, filteredChoices.length - 1) : 0
  const activeChoice = filteredChoices[safeActiveIndex]
  const resolvedEffort = useMemo(() => {
    if (!activeChoice || activeChoice.efforts.length === 0) {
      return undefined
    }
    if (selectedEffort && activeChoice.efforts.some((e) => e.value === selectedEffort)) {
      return selectedEffort
    }
    return activeChoice.defaultEffort ?? activeChoice.efforts[0]?.value
  }, [activeChoice, selectedEffort])

  useEffect(() => {
    if (!open) {
      return
    }
    activeRowRef.current?.scrollIntoView({ block: 'nearest' })
  }, [open, safeActiveIndex, filteredChoices.length])

  useEffect(() => {
    if (!open) {
      return
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing) {
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        if (filter.length > 0) {
          setFilter('')
          setActiveIndex(0)
          setSelectedEffort(undefined)
        } else {
          onCancel()
        }
        return
      }
      if (
        event.key === 'ArrowDown' ||
        (event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === 'n')
      ) {
        event.preventDefault()
        event.stopPropagation()
        if (filteredChoices.length === 0) {
          return
        }
        const nextIndex = (safeActiveIndex + 1) % filteredChoices.length
        setActiveIndex(nextIndex)
        setSelectedEffort(filteredChoices[nextIndex]?.defaultEffort)
        return
      }
      if (
        event.key === 'ArrowUp' ||
        (event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === 'p')
      ) {
        event.preventDefault()
        event.stopPropagation()
        if (filteredChoices.length === 0) {
          return
        }
        const prevIndex = (safeActiveIndex - 1 + filteredChoices.length) % filteredChoices.length
        setActiveIndex(prevIndex)
        setSelectedEffort(filteredChoices[prevIndex]?.defaultEffort)
        return
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault()
        event.stopPropagation()
        if (!activeChoice || activeChoice.efforts.length <= 1) {
          return
        }
        const idx = activeChoice.efforts.findIndex((e) => e.value === resolvedEffort)
        const nextIdx = Math.min(activeChoice.efforts.length - 1, idx === -1 ? 0 : idx + 1)
        setSelectedEffort(activeChoice.efforts[nextIdx]?.value)
        return
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        event.stopPropagation()
        if (!activeChoice || activeChoice.efforts.length <= 1) {
          return
        }
        const idx = activeChoice.efforts.findIndex((e) => e.value === resolvedEffort)
        const prevIdx = Math.max(0, idx === -1 ? 0 : idx - 1)
        setSelectedEffort(activeChoice.efforts[prevIdx]?.value)
        return
      }
      if (event.key === 'Enter') {
        event.preventDefault()
        event.stopPropagation()
        if (activeChoice) {
          confirmChoiceSelection(agent, activeChoice, resolvedEffort, onConfirm)
        }
        return
      }
      if (event.key === 'Backspace') {
        event.preventDefault()
        event.stopPropagation()
        if (filter.length > 0) {
          setFilter((prev) => prev.slice(0, -1))
          setActiveIndex(0)
          setSelectedEffort(undefined)
        }
        return
      }
      if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault()
        event.stopPropagation()
        setFilter((prev) => prev + event.key)
        setActiveIndex(0)
        setSelectedEffort(undefined)
      }
    }

    window.addEventListener('keydown', handleKeyDown, true)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [
    open,
    filter,
    filteredChoices,
    safeActiveIndex,
    activeChoice,
    resolvedEffort,
    agent,
    onConfirm,
    onCancel
  ])

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-background/60 pt-[14vh] backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onCancel()
        }
      }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="flex w-full max-w-[540px] flex-col overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-xl">
        <div className="flex items-center justify-between gap-3 border-b border-border px-3.5 py-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate text-sm font-medium">{title}</span>
              <span className="rounded bg-foreground/8 px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground uppercase">
                {agent}
              </span>
            </div>
            {subtitle ? (
              <p className="mt-0.5 truncate text-xs text-muted-foreground">{subtitle}</p>
            ) : null}
          </div>
          {filter ? (
            <div className="flex shrink-0 items-center gap-1.5 rounded-md border border-border bg-background/60 px-2 py-0.5 text-xs text-foreground">
              <Search className="size-3 text-muted-foreground" />
              <span className="max-w-[140px] truncate font-mono">{filter}</span>
            </div>
          ) : null}
        </div>

        <div className="max-h-[340px] overflow-y-auto p-1.5 scrollbar-sleek">
          {filteredChoices.length === 0 ? (
            <div className="px-3 py-8 text-center text-xs text-muted-foreground">
              {allChoices.length === 0 && !usesSeedModels
                ? 'Loading models…'
                : 'No matching models'}
            </div>
          ) : (
            filteredChoices.map((choice, index) => {
              const isActive = index === safeActiveIndex
              const isCurrent = matchesCurrentModel(agent, choice, currentModelHint)
              const usageCount = usageMap[choice.frequencyKey]?.count ?? 0
              const rowEffort = isActive ? resolvedEffort : choice.defaultEffort

              return (
                <button
                  key={choice.frequencyKey}
                  ref={isActive ? activeRowRef : undefined}
                  type="button"
                  onMouseMove={() => {
                    if (!isActive) {
                      setActiveIndex(index)
                      setSelectedEffort(choice.defaultEffort)
                    }
                  }}
                  onClick={() => {
                    const effortToUse = isActive ? resolvedEffort : choice.defaultEffort
                    confirmChoiceSelection(agent, choice, effortToUse, onConfirm)
                  }}
                  className={cn(
                    'flex w-full items-center justify-between gap-3 rounded-md px-2.5 py-1.5 text-left text-[13px] transition-colors outline-none',
                    isActive
                      ? 'bg-accent text-accent-foreground'
                      : 'text-foreground hover:bg-foreground/6'
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-medium">{choice.label}</span>
                    {isCurrent ? (
                      <span className="shrink-0 rounded bg-foreground/10 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                        Current
                      </span>
                    ) : null}
                    {usageCount > 0 ? (
                      <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
                        ×{usageCount}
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
                              onClick={() => {
                                setSelectedEffort(effort.value)
                                confirmChoiceSelection(agent, choice, effort.value, onConfirm)
                              }}
                              className={cn(
                                'rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors',
                                selected
                                  ? 'bg-foreground text-background'
                                  : 'bg-foreground/8 text-muted-foreground hover:bg-foreground/15'
                              )}
                            >
                              {effort.label}
                            </span>
                          )
                        })}
                      </div>
                    ) : (
                      <span className="shrink-0 text-[11px] text-muted-foreground">
                        {choice.efforts.find((effort) => effort.value === rowEffort)?.label ??
                          rowEffort}
                      </span>
                    )
                  ) : null}
                </button>
              )
            })
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border bg-muted/30 px-3.5 py-1.5 text-[11px] text-muted-foreground">
          <span>↑↓ Model · ←→ Effort · Type to filter · Enter {confirmLabel} · Esc Cancel</span>
          {usesSeedModels ? <span className="shrink-0 opacity-75">Seed list</span> : null}
        </div>
      </div>
    </div>,
    document.body
  )
}
