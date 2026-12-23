import { ForkQuickModelPickerDialog } from '@/components/agent/ForkQuickModelPickerDialog'
import { useForkModelPickerCopy } from '@/components/agent/fork-model-picker-i18n'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { runtimeEnvironmentIdOrLocalUnlessTwin } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { useAppStore } from '@/store'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  cancelAgentShortcutModelPick,
  confirmAgentShortcutModelPick,
  usePendingAgentShortcutModelPick
} from './fork-agent-shortcut-model-picker'

export function ForkAgentShortcutModelPickerHost(): React.JSX.Element | null {
  const copy = useForkModelPickerCopy()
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
      title={copy.newTabTitle(getAgentLabel(pendingPick.agent))}
      confirmLabel={copy.launchAction}
      onConfirm={confirmAgentShortcutModelPick}
      onCancel={cancelAgentShortcutModelPick}
    />
  )
}
