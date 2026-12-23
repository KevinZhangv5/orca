import { useEffect, useMemo, useRef, useState } from 'react'
import * as DialogPrimitive from 'radix-ui/dialog'
import { CornerDownLeft, Search, X } from 'lucide-react'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { cn } from '@/lib/class-names'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { useAppStore } from '@/store'
import { Dialog, DialogOverlay, DialogPortal } from '@/components/ui/dialog'
import { AgentIcon } from './icons/AgentIcon'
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
import { useForkModelPickerCopy } from './fork-model-picker-i18n'
import { ForkQuickModelPickerRow } from './ForkQuickModelPickerRow'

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

const KBD_CLASS =
  'inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border border-border/80 bg-background/80 px-1 font-mono text-[10px] leading-none text-foreground/80 shadow-[0_1px_0_var(--border)]'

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
  confirmLabel,
  onConfirm,
  onCancel
}: ForkQuickModelPickerDialogProps): React.JSX.Element {
  const copy = useForkModelPickerCopy()
  const resolvedConfirmLabel = confirmLabel ?? copy.confirmAction
  const configuredChoices = useAppStore((state) => state.settings?.agentLaunchChoices?.[agent])
  const { catalog, usesSeedModels } = useAgentSettingsModelCatalog(
    agent,
    open ? target : null,
    configuredChoices?.model
  )
  const [filter, setFilter] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [selectedEffort, setSelectedEffort] = useState<string | undefined>(undefined)
  const activeRowRef = useRef<HTMLDivElement | null>(null)

  const usageMap = useMemo(() => (open ? readModelUsageMap(agent) : {}), [agent, open])

  const allChoices = useMemo(
    () =>
      open
        ? buildQuickModelChoices({
            agent,
            catalog,
            configuredDefaultModel: configuredChoices?.model,
            configuredDefaultEffort: configuredChoices?.options?.effort,
            usageMap
          })
        : [],
    [agent, catalog, configuredChoices?.model, configuredChoices?.options?.effort, open, usageMap]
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
    activeRowRef.current?.scrollIntoView({ block: 'nearest' })
  }, [safeActiveIndex, filteredChoices.length])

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
      const isCtrl = event.ctrlKey && !event.metaKey && !event.altKey
      const keyLower = event.key.toLowerCase()
      const moveModel = (delta: 1 | -1): void => {
        if (filteredChoices.length === 0) {
          return
        }
        const next = (safeActiveIndex + delta + filteredChoices.length) % filteredChoices.length
        setActiveIndex(next)
        setSelectedEffort(filteredChoices[next]?.defaultEffort)
      }
      const moveEffort = (delta: 1 | -1): void => {
        if (!activeChoice || activeChoice.efforts.length <= 1) {
          return
        }
        const idx = activeChoice.efforts.findIndex((e) => e.value === resolvedEffort)
        const base = idx === -1 ? 0 : idx
        const next = Math.max(0, Math.min(activeChoice.efforts.length - 1, base + delta))
        setSelectedEffort(activeChoice.efforts[next]?.value)
      }
      if (event.key === 'ArrowDown' || (isCtrl && keyLower === 'n')) {
        event.preventDefault()
        event.stopPropagation()
        moveModel(1)
        return
      }
      if (event.key === 'ArrowUp' || (isCtrl && keyLower === 'p')) {
        event.preventDefault()
        event.stopPropagation()
        moveModel(-1)
        return
      }
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault()
        event.stopPropagation()
        moveEffort(event.key === 'ArrowRight' ? 1 : -1)
        return
      }
      const isCmdNConfirm =
        !event.repeat &&
        event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey &&
        event.code === 'KeyN'
      if (event.key === 'Enter' || isCmdNConfirm) {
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

  const agentLabel = getAgentLabel(agent)

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          onCancel()
        }
      }}
    >
      <DialogPortal>
        <DialogOverlay />
        <DialogPrimitive.Content
          data-slot="fork-model-picker-dialog"
          onOpenAutoFocus={(event) => event.preventDefault()}
          className={cn(
            'fixed top-[16vh] left-[50%] z-50 flex w-[min(560px,calc(100vw-2rem))] translate-x-[-50%] flex-col overflow-hidden rounded-xl border border-floating-border/80 bg-dialog-surface text-foreground shadow-[0_26px_84px_rgba(0,0,0,0.32),inset_0_1px_0_rgba(255,255,255,0.08)] outline-none dark:shadow-[0_28px_88px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.06)] data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95'
          )}
        >
          <div className="flex items-center justify-between gap-3 border-b border-border/70 px-4 py-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-md border border-border/70 bg-muted/60">
                <AgentIcon agent={agent} size={16} />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <DialogPrimitive.Title className="truncate text-[14px] font-semibold leading-tight">
                    {title}
                  </DialogPrimitive.Title>
                  <span className="shrink-0 rounded-md bg-foreground/7 px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                    {agentLabel}
                  </span>
                </div>
                <DialogPrimitive.Description
                  className={cn(
                    'mt-0.5 truncate text-xs text-muted-foreground',
                    !subtitle && 'sr-only'
                  )}
                >
                  {subtitle ?? title}
                </DialogPrimitive.Description>
              </div>
            </div>
            <button
              type="button"
              onClick={onCancel}
              aria-label={copy.hintCancel}
              className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/8 hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          </div>

          <div
            data-cmdk-input-wrapper=""
            className="flex h-10 shrink-0 items-center gap-2.5 border-b border-border/70 bg-muted/20 px-4"
          >
            <Search className="size-3.5 shrink-0 text-muted-foreground/80" />
            {filter ? (
              <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-foreground">
                {filter}
                <span className="ml-0.5 inline-block h-3.5 w-[1.5px] animate-pulse bg-foreground/70 align-middle" />
              </span>
            ) : (
              <span className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground/80">
                {copy.filterPlaceholder}
              </span>
            )}
            {filter ? (
              <button
                type="button"
                aria-label={copy.clearFilter}
                onClick={() => {
                  setFilter('')
                  setActiveIndex(0)
                  setSelectedEffort(undefined)
                }}
                className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
              >
                <X className="size-3" />
              </button>
            ) : null}
          </div>

          <div role="listbox" className="max-h-[360px] overflow-y-auto p-2 scrollbar-sleek">
            {filteredChoices.length === 0 ? (
              <div className="px-3 py-10 text-center text-xs text-muted-foreground">
                {allChoices.length === 0 && !usesSeedModels
                  ? copy.loadingModels
                  : copy.noMatchingModels}
              </div>
            ) : (
              filteredChoices.map((choice, index) => {
                const isActive = index === safeActiveIndex
                const isCurrent = matchesCurrentModel(agent, choice, currentModelHint)
                const rowEffort = isActive ? resolvedEffort : choice.defaultEffort
                return (
                  <ForkQuickModelPickerRow
                    key={choice.frequencyKey}
                    choice={choice}
                    isActive={isActive}
                    isCurrent={isCurrent}
                    rowEffort={rowEffort}
                    copy={copy}
                    rowRef={isActive ? activeRowRef : undefined}
                    onHighlight={() => {
                      setActiveIndex(index)
                      setSelectedEffort(choice.defaultEffort)
                    }}
                    onSelect={() => {
                      const effortToUse = isActive ? resolvedEffort : choice.defaultEffort
                      confirmChoiceSelection(agent, choice, effortToUse, onConfirm)
                    }}
                    onPickEffort={(effortValue) => {
                      setSelectedEffort(effortValue)
                      confirmChoiceSelection(agent, choice, effortValue, onConfirm)
                    }}
                  />
                )
              })
            )}
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-border/70 bg-muted/30 px-4 py-2 text-[11px] text-muted-foreground">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1">
                <kbd className={KBD_CLASS}>↑</kbd>
                <kbd className={KBD_CLASS}>↓</kbd>
                <span>{copy.hintModel}</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd className={KBD_CLASS}>←</kbd>
                <kbd className={KBD_CLASS}>→</kbd>
                <span>{copy.hintEffort}</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd className={KBD_CLASS}>
                  <CornerDownLeft className="size-2.5" />
                </kbd>
                <span>{resolvedConfirmLabel}</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd className={KBD_CLASS}>Esc</kbd>
                <span>{copy.hintCancel}</span>
              </span>
            </div>
            {usesSeedModels ? (
              <span className="shrink-0 rounded bg-foreground/6 px-1.5 py-0.5 text-[10px]">
                {copy.seedListBadge}
              </span>
            ) : null}
          </div>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  )
}
