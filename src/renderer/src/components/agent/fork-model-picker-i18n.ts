import { useIntlLocale } from '@/i18n/use-translate'

export type ForkModelPickerCopy = {
  newTabTitle: (agentLabel: string) => string
  switchModelTitle: string
  switchModelSubtitleCodex: string
  switchModelSubtitleDefault: string
  launchAction: string
  switchAction: string
  confirmAction: string
  filterPlaceholder: string
  clearFilter: string
  loadingModels: string
  noMatchingModels: string
  currentBadge: string
  defaultBadge: string
  seedListBadge: string
  hintModel: string
  hintEffort: string
  hintConfirm: string
  hintCancel: string
  effortLabels: Readonly<Record<string, string>>
  toastSwitching: string
  toastUnsupportedAgent: string
  toastAgentBusy: string
  toastTransportUnavailable: string
  toastSwitched: (modelLabel: string, effortLabel?: string) => string
  toastSwitchFailed: (reason: string) => string
  toastDraftRestored: string
}

const ZH_COPY: ForkModelPickerCopy = {
  newTabTitle: (agentLabel) => `新建 ${agentLabel} 标签页`,
  switchModelTitle: '快速切换模型',
  switchModelSubtitleCodex: '仅对当前 Codex 会话生效，不修改全局默认',
  switchModelSubtitleDefault: '不重启终端，原地切换当前会话模型',
  launchAction: '启动',
  switchAction: '切换',
  confirmAction: '确认',
  filterPlaceholder: '直接键入关键词筛选模型…',
  clearFilter: '清除筛选',
  loadingModels: '正在加载模型列表…',
  noMatchingModels: '未找到匹配的模型',
  currentBadge: '当前',
  defaultBadge: '默认',
  seedListBadge: '内置列表',
  hintModel: '模型',
  hintEffort: '推理强度',
  hintConfirm: '确认',
  hintCancel: '取消',
  effortLabels: {
    none: '无',
    minimal: '极低',
    low: '低',
    medium: '中',
    high: '高',
    xhigh: '超高',
    max: '最高'
  },
  toastSwitching: '正在切换模型，请稍候…',
  toastUnsupportedAgent: '当前终端不是 Antigravity 或 Codex，暂不支持无重启切换模型',
  toastAgentBusy: 'Agent 正在生成回复，请等待完成后再切换模型',
  toastTransportUnavailable: '当前终端连接不可用，无法切换模型',
  toastSwitched: (modelLabel, effortLabel) =>
    effortLabel ? `已切换模型为 ${modelLabel} · ${effortLabel}` : `已切换模型为 ${modelLabel}`,
  toastSwitchFailed: (reason) => `切换模型失败：${reason}`,
  toastDraftRestored: '输入草稿已恢复'
}

const EN_COPY: ForkModelPickerCopy = {
  newTabTitle: (agentLabel) => `New ${agentLabel} tab`,
  switchModelTitle: 'Switch model',
  switchModelSubtitleCodex: 'Applies to this Codex session only',
  switchModelSubtitleDefault: 'Switch the active session model without restarting',
  launchAction: 'Launch',
  switchAction: 'Switch',
  confirmAction: 'Confirm',
  filterPlaceholder: 'Type to filter models…',
  clearFilter: 'Clear filter',
  loadingModels: 'Loading models…',
  noMatchingModels: 'No matching models',
  currentBadge: 'Current',
  defaultBadge: 'Default',
  seedListBadge: 'Seed list',
  hintModel: 'Model',
  hintEffort: 'Effort',
  hintConfirm: 'Confirm',
  hintCancel: 'Cancel',
  effortLabels: {
    none: 'None',
    minimal: 'Minimal',
    low: 'Low',
    medium: 'Medium',
    high: 'High',
    xhigh: 'XHigh',
    max: 'Max'
  },
  toastSwitching: 'Switching model, please wait…',
  toastUnsupportedAgent: 'Only Antigravity and Codex support in-place model switching',
  toastAgentBusy: 'Agent is still responding; wait until it finishes before switching',
  toastTransportUnavailable: 'Terminal transport is unavailable; cannot switch model',
  toastSwitched: (modelLabel, effortLabel) =>
    effortLabel ? `Switched to ${modelLabel} · ${effortLabel}` : `Switched to ${modelLabel}`,
  toastSwitchFailed: (reason) => `Failed to switch model: ${reason}`,
  toastDraftRestored: 'Your draft has been restored'
}

export function isChineseLocale(locale: string): boolean {
  return locale.toLowerCase().startsWith('zh')
}

export function getForkModelPickerCopy(locale: string): ForkModelPickerCopy {
  return isChineseLocale(locale) ? ZH_COPY : EN_COPY
}

export function useForkModelPickerCopy(): ForkModelPickerCopy {
  return getForkModelPickerCopy(useIntlLocale())
}
