import { ForkQuickModelPickerDialog } from '@/components/agent/ForkQuickModelPickerDialog'
import { runtimeEnvironmentIdOrLocalUnlessTwin } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { useAppStore } from '@/store'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  cancelAgentShortcutModelPick,
  confirmAgentShortcutModelPick,
  usePendingAgentShortcutModelPick
} from './fork-agent-shortcut-model-picker'

export function ForkAgentShortcutModelPickerHost(): React.JSX.Element | null {
  const pendingPick = usePendingAgentShortcutModelPick()
  if (!pendingPick) {
    return null
  }
  const environmentId = runtimeEnvironmentIdOrLocalUnlessTwin(
    useAppStore.getState(),
    pendingPick.worktreeId
  )
  const target: RuntimeClientTarget = environmentId
    ? { kind: 'environment', environmentId }
    : { kind: 'local' }

  return (
    <ForkQuickModelPickerDialog
      open
      agent={pendingPick.agent}
      target={target}
      title={`New ${pendingPick.agent} tab`}
      confirmLabel="Launch"
      onConfirm={confirmAgentShortcutModelPick}
      onCancel={cancelAgentShortcutModelPick}
    />
  )
}
