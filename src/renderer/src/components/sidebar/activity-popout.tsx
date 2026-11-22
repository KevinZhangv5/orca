import { useId, useRef, type ReactNode } from 'react'
import { AppWindow, Bell, MoveDiagonal2, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useShortcutKeyDetails } from '@/lib/keyboard/useShortcutLabel'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import {
  ACTIVITY_POPOUT_COLLISION_PADDING,
  useActivityPopoutResize
} from './use-activity-popout-resize'

const viewportInset = ACTIVITY_POPOUT_COLLISION_PADDING * 2

export function ActivityPopoutAnchor({ left }: { left: number }): React.JSX.Element {
  return <PopoverAnchor className="pointer-events-none fixed top-12" style={{ left }} aria-hidden />
}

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

export function ActivityPopoutContent({
  children,
  navigatingRef,
  replyTriggerRef
}: {
  children: ReactNode
  navigatingRef?: React.RefObject<boolean>
  replyTriggerRef?: React.RefObject<HTMLButtonElement | null>
}): React.JSX.Element {
  useTranslation()
  const titleId = useId()
  const resizeInstructionsId = useId()
  const previousFocus = useRef<HTMLElement | null>(null)
  const interactedOutside = useRef(false)
  const setOpen = useAppStore((s) => s.setActivityPopoutOpen)
  const { panelRef, size, cancelResize, handleProps } = useActivityPopoutResize()
  return (
    <PopoverContent
      ref={panelRef}
      align="start"
      side="bottom"
      sticky="always"
      collisionPadding={ACTIVITY_POPOUT_COLLISION_PADDING}
      surface="panel"
      className="z-40 flex flex-col"
      style={{
        width: size.width,
        height: size.height,
        maxWidth: `calc(100vw - ${viewportInset}px)`,
        maxHeight: `min(calc(100vh - ${viewportInset}px), var(--radix-popover-content-available-height))`
      }}
      aria-labelledby={titleId}
      onInteractOutside={(event) => {
        if (replyTriggerRef?.current) {
          event.preventDefault()
          return
        }
        interactedOutside.current = true
      }}
      onOpenAutoFocus={() => {
        if (navigatingRef) {
          navigatingRef.current = false
        }
        interactedOutside.current = false
        previousFocus.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null
      }}
      onCloseAutoFocus={(event) => {
        cancelResize()
        if (navigatingRef?.current) {
          event.preventDefault()
          return
        }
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
      <div className="flex shrink-0 justify-end px-1 pb-1 text-muted-foreground">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="cursor-nwse-resize touch-none select-none"
          aria-label={translate('dashboard.sidebar.resizeActivityPopout', 'Resize activity popout')}
          aria-describedby={resizeInstructionsId}
          aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown"
          {...handleProps}
        >
          <MoveDiagonal2 aria-hidden />
        </Button>
        <span id={resizeInstructionsId} className="sr-only">
          {translate(
            'dashboard.sidebar.resizeActivityPopoutInstructions',
            'Use the arrow keys to resize. Hold Shift for larger steps.'
          )}
        </span>
      </div>
    </PopoverContent>
  )
}
