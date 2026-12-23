import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ForkQuickModelPickerDialog } from '@/components/agent/ForkQuickModelPickerDialog'
import { useForkModelPickerCopy } from '@/components/agent/fork-model-picker-i18n'
import type {
  QuickModelChoice,
  QuickModelSelection
} from '@/components/agent/fork-model-picker-catalog'
import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'
import { runtimeEnvironmentIdOrLocalUnlessTwin } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { useAppStore } from '@/store'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { makePaneKey } from '../../../../../shared/workspace-layout/stable-pane-id'
import type { TerminalPaneController } from '../controller/use-terminal-pane-controller'
import {
  runTerminalInPlaceModelSwitch,
  type TerminalModelSwitchAgent
} from './fork-terminal-model-switch-drivers'

export function isTerminalQuickModelSwitchChord(event: KeyboardEvent, isMac: boolean): boolean {
  if (event.shiftKey || event.code !== 'KeyM') {
    return false
  }
  if (isMac) {
    return event.metaKey && event.altKey && !event.ctrlKey
  }
  return event.ctrlKey && event.altKey && !event.metaKey
}

function asSupportedAgent(agentId: string | null | undefined): TerminalModelSwitchAgent | null {
  return agentId === 'antigravity' || agentId === 'codex' ? agentId : null
}

function resolvePickerTarget(worktreeId: string | null | undefined): RuntimeClientTarget {
  const envId = runtimeEnvironmentIdOrLocalUnlessTwin(useAppStore.getState(), worktreeId)
  return envId ? { kind: 'environment', environmentId: envId } : { kind: 'local' }
}

export function ForkTerminalModelSwitchOverlay({
  controller
}: {
  controller: TerminalPaneController
}): React.JSX.Element | null {
  const copy = useForkModelPickerCopy()
  const copyRef = useRef(copy)
  copyRef.current = copy

  const [open, setOpen] = useState(false)
  const [agent, setAgent] = useState<TerminalModelSwitchAgent | null>(null)
  const switchingRef = useRef(false)
  const controllerRef = useRef(controller)
  controllerRef.current = controller

  const isMac = getShortcutPlatform() === 'darwin'

  const restoreFocus = (): void => {
    const current = controllerRef.current
    const pane = current.managerRef.current?.getActivePane() ?? current.activePane
    pane?.terminal.focus()
  }

  useEffect(() => {
    if (!controller.isActive) {
      return
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (!isTerminalQuickModelSwitchChord(event, isMac)) {
        return
      }
      event.preventDefault()
      event.stopPropagation()

      const c = copyRef.current
      if (switchingRef.current) {
        toast.info(c.toastSwitching)
        return
      }

      const current = controllerRef.current
      const supportedAgent = asSupportedAgent(current.activeAgentId)
      if (!supportedAgent) {
        toast.info(c.toastUnsupportedAgent)
        return
      }

      const pane = current.managerRef.current?.getActivePane() ?? current.activePane
      if (!pane) {
        return
      }

      const paneKey = makePaneKey(current.tabId, pane.leafId)
      const statusRow = useAppStore.getState().agentStatusByPaneKey.get(paneKey)
      if (statusRow?.state === 'working') {
        toast.info(c.toastAgentBusy)
        return
      }

      setAgent(supportedAgent)
      setOpen(true)
    }

    window.addEventListener('keydown', handleKeyDown, true)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [controller.isActive, isMac])

  const handleCancel = (): void => {
    setOpen(false)
    restoreFocus()
  }

  const handleConfirm = (selection: QuickModelSelection, choice: QuickModelChoice): void => {
    setOpen(false)
    restoreFocus()

    const c = copyRef.current
    const current = controllerRef.current
    const activeAgent = agent ?? asSupportedAgent(current.activeAgentId)
    const pane = current.managerRef.current?.getActivePane() ?? current.activePane
    const transport = pane ? current.paneTransportsRef.current.get(pane.id) : undefined
    if (!activeAgent || !pane || !transport) {
      toast.error(c.toastTransportUnavailable)
      return
    }

    switchingRef.current = true
    void runTerminalInPlaceModelSwitch({
      agent: activeAgent,
      terminal: pane.terminal,
      transport,
      selection,
      choice
    })
      .then((result) => {
        if (result.ok) {
          const effortLabel = selection.effort
            ? (c.effortLabels[selection.effort.toLowerCase()] ?? selection.effort)
            : undefined
          toast.success(c.toastSwitched(selection.modelLabel, effortLabel))
          return
        }
        toast.error(c.toastSwitchFailed(result.reason), {
          description: result.draftRestored ? c.toastDraftRestored : undefined
        })
      })
      .finally(() => {
        switchingRef.current = false
      })
  }

  if (!open || !agent) {
    return null
  }

  return (
    <ForkQuickModelPickerDialog
      open={open}
      agent={agent}
      target={resolvePickerTarget(controller.worktreeId)}
      title={copy.switchModelTitle}
      subtitle={agent === 'codex' ? copy.switchModelSubtitleCodex : copy.switchModelSubtitleDefault}
      confirmLabel={copy.switchAction}
      onConfirm={handleConfirm}
      onCancel={handleCancel}
    />
  )
}
