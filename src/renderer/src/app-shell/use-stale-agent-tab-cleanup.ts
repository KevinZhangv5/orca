import { useEffect } from 'react'
import { canCloseStaleAgentTabs, readStaleAgentTabCloseDays } from '@/lib/stale-agent-tab-policy'
import { useAppStore } from '@/store'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import {
  getWindowParkVisible,
  subscribeWindowParkVisibility
} from '@/lib/window-activity/window-park-visibility'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { closeStaleStructuredAgentTab } from '@/lib/stale-structured-agent-tab'
import { closeStaleTerminalAgentTab } from '@/lib/stale-terminal-agent-tab'
import type { AgentHibernationConfirmationState } from '@/lib/agent-session/hibernation/agent-hibernation-confirmation'
import { waitForNativeChatComposerDrafts } from '@/components/native-chat/drafts/native-chat-composer-draft-load'

const SCAN_INTERVAL_MS = 60 * 60 * 1000
let scanInFlight: { promise: Promise<void>; signal: AbortSignal } | undefined

export function useStaleAgentTabCleanup(ready: boolean): void {
  const days = useAppStore(readStaleAgentTabCloseDays)
  useEffect(() => {
    if (!ready || days === 0 || isPairedWebClientWindow()) {
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    let previous: AgentHibernationConfirmationState = {}
    const canScan = () => !signal.aborted && canCloseStaleAgentTabs(useAppStore.getState(), days)
    const scan = async (): Promise<void> => {
      await waitForNativeChatComposerDrafts(1_500)
      const next: AgentHibernationConfirmationState = {}
      const tabs = Object.values(useAppStore.getState().unifiedTabsByWorktree).flat()
      for (const tab of tabs) {
        if (!canScan()) {
          return
        }
        try {
          if (tab.contentType === 'agent-session') {
            await closeStaleStructuredAgentTab(tab, signal, days)
          } else if (tab.contentType === 'terminal') {
            Object.assign(next, await closeStaleTerminalAgentTab(tab, previous, signal, days))
          }
        } catch {
          // Unavailable owners and incomplete evidence leave the individual window open.
        }
      }
      if (canScan()) {
        previous = next
      }
    }

    const check = (): void => {
      if (!canScan()) {
        return
      }
      if (scanInFlight) {
        if (scanInFlight.signal.aborted) {
          void scanInFlight.promise.finally(() => {
            if (canScan()) {
              check()
            }
          })
        }
        return
      }
      scanInFlight = {
        signal,
        promise: scan().finally(() => {
          scanInFlight = undefined
        })
      }
    }

    const checkWhenVisible = () => {
      if (getWindowParkVisible()) {
        check()
      }
    }
    const stopInterval = installWindowVisibilityInterval({
      run: checkWhenVisible,
      intervalMs: SCAN_INTERVAL_MS
    })
    const unsubscribe = subscribeWindowParkVisibility(checkWhenVisible)
    const unsubscribeResume = window.api?.ui?.onSystemResumed?.(checkWhenVisible)
    return () => {
      controller.abort()
      stopInterval()
      unsubscribe()
      unsubscribeResume?.()
    }
  }, [ready, days])
}
