import { useId, useRef, type ReactNode } from 'react'
import { AppWindow, Bell, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useShortcutKeyDetails } from '@/hooks/useShortcutLabel'
import { ShortcutKeyCombo } from '@/components/ShortcutKeyCombo'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'

export function ActivityPopoutTrigger(): React.JSX.Element {
  useTranslation()
  const open = useAppStore((s) => s.activityPopoutOpen)
  const { keys, doubleTap } = useShortcutKeyDetails('activity.togglePopout')
  const label = translate('dashboard.sidebar.activityPopout', 'Activity popout')
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <PopoverTrigger asChild>
          <Button variant={open ? 'secondary' : 'ghost'} size="icon-xs" aria-label={label}>
            <AppWindow className="size-3.5" />
          </Button>
        </PopoverTrigger>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        <span className="flex items-center gap-2">
          {label}
          {keys.length ? <ShortcutKeyCombo keys={keys} doubleTap={doubleTap} /> : null}
        </span>
      </TooltipContent>
    </Tooltip>
  )
}

export function ActivityPopoutContent({ children }: { children: ReactNode }): React.JSX.Element {
  useTranslation()
  const titleId = useId()
  const previousFocus = useRef<HTMLElement | null>(null)
  const interactedOutside = useRef(false)
  const setOpen = useAppStore((s) => s.setActivityPopoutOpen)
  return (
    <PopoverContent
      align="start"
      side="bottom"
      surface="panel"
      className="z-40 flex h-[min(24rem,var(--radix-popover-content-available-height))] w-[min(26rem,calc(100vw-1rem))] flex-col"
      aria-labelledby={titleId}
      onInteractOutside={() => {
        interactedOutside.current = true
      }}
      onOpenAutoFocus={() => {
        interactedOutside.current = false
        previousFocus.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null
      }}
      onCloseAutoFocus={(event) => {
        if (!interactedOutside.current && previousFocus.current?.isConnected) {
          previousFocus.current.focus()
          event.preventDefault()
        }
      }}
    >
      <div className="flex shrink-0 items-center justify-between border-b border-border px-3 py-1.5">
        <h2 id={titleId} className="flex items-center gap-2 text-sm font-semibold">
          <Bell className="size-4 text-muted-foreground" aria-hidden />
          {translate('dashboard.sidebar.openActivity', 'View activity')}
        </h2>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={translate('dashboard.sidebar.closeActivityPopout', 'Close activity popout')}
          onClick={() => setOpen(false)}
        >
          <X className="size-3.5" />
        </Button>
      </div>
      {children}
    </PopoverContent>
  )
}
