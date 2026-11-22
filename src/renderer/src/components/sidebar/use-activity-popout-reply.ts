import { useCallback, useEffect, useRef, useState } from 'react'
import { useAppStore } from '@/store'
import type { AgentTerminalDialogCard } from '../dashboard/terminal-preview/AgentTerminalDialog'
import {
  buildActivityThreadQuickReplyCard,
  resolveActivityThreadQuickReplyTarget
} from '../activity/activity-thread-quick-reply'
import type { AgentPaneThread } from '../activity/threads/activity-thread-types'

function isReplyTriggerInView(trigger: HTMLButtonElement): boolean {
  const scroller = trigger.closest('[data-activity-virtual-list]')?.parentElement
  if (!trigger.isConnected || !scroller) {
    return false
  }
  const button = trigger.getBoundingClientRect()
  const viewport = scroller.getBoundingClientRect()
  return button.top >= viewport.top && button.bottom <= viewport.bottom
}

export function useActivityPopoutReply(
  open: boolean,
  selectThread: (thread: AgentPaneThread) => boolean,
  fallbackFocusRef: React.RefObject<HTMLElement | null>
) {
  const setOpen = useAppStore((state) => state.setActivityPopoutOpen)
  const navigatingRef = useRef(false)
  const replyTriggerRef = useRef<HTMLButtonElement | null>(null)
  const [reply, setReply] = useState<{
    card: AgentTerminalDialogCard
    thread: AgentPaneThread
  } | null>(null)
  const ptyId = useAppStore((state) =>
    open && reply ? resolveActivityThreadQuickReplyTarget(state, reply.thread)?.ptyId : undefined
  )

  useEffect(
    () =>
      useAppStore.subscribe((state, previous) => {
        if (!state.activityPopoutOpen && previous.activityPopoutOpen) {
          setReply(null)
        }
      }),
    []
  )

  const openReply = useCallback((thread: AgentPaneThread, trigger: HTMLButtonElement) => {
    const card = buildActivityThreadQuickReplyCard(useAppStore.getState(), thread)
    if (card) {
      replyTriggerRef.current = trigger
      setReply({ card, thread })
    }
  }, [])

  const selectPopoutThread = useCallback(
    (thread: AgentPaneThread): boolean => {
      navigatingRef.current = true
      if (!selectThread(thread)) {
        navigatingRef.current = false
        return false
      }
      setOpen(false)
      return true
    },
    [selectThread, setOpen]
  )

  const closeReply = useCallback((nextOpen: boolean) => {
    if (!nextOpen) {
      setReply(null)
    }
  }, [])

  const restoreReplyFocus = useCallback(
    (event: Event) => {
      event.preventDefault()
      const trigger = replyTriggerRef.current
      replyTriggerRef.current = null
      if (navigatingRef.current || !useAppStore.getState().activityPopoutOpen) {
        return
      }
      // Group changes can remount or scroll the trigger out of view while the terminal is open.
      const target = trigger && isReplyTriggerInView(trigger) ? trigger : fallbackFocusRef.current
      target?.focus({ preventScroll: true })
    },
    [fallbackFocusRef]
  )

  return {
    card:
      open && reply ? { ...reply.card, ptyId: ptyId === reply.card.ptyId ? ptyId : null } : null,
    openReply,
    closeReply,
    restoreReplyFocus,
    revealReply: () => Boolean(reply && selectPopoutThread(reply.thread)),
    selectPopoutThread,
    navigatingRef,
    replyTriggerRef
  }
}
