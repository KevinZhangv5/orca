import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import { parseAntigravityLevelModelId } from '../../../../shared/agent-session/options/catalog-providers/agent-session-option-catalog-antigravity'

export const FORK_MODEL_USAGE_STORAGE_KEY = 'orca.fork.modelUsageFrequency.v1'

export type ModelUsageEntry = {
  count: number
  lastUsedAt: number
}

export type ModelUsageMap = Readonly<Record<string, ModelUsageEntry>>

type StoredUsageTable = Record<string, Record<string, ModelUsageEntry>>

export function normalizeModelFrequencyKey(agent: TuiAgent, modelId: string): string {
  if (agent === 'antigravity') {
    const parsed = parseAntigravityLevelModelId(modelId)
    if (parsed && parsed.separator === '-') {
      return parsed.family
    }
  }
  return modelId
}

function readStoredTable(): StoredUsageTable {
  if (typeof localStorage === 'undefined') {
    return {}
  }
  try {
    const raw = localStorage.getItem(FORK_MODEL_USAGE_STORAGE_KEY)
    if (!raw) {
      return {}
    }
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {}
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: validated plain object structure above.
    return parsed as StoredUsageTable
  } catch {
    return {}
  }
}

export function readModelUsageMap(agent: TuiAgent): ModelUsageMap {
  const table = readStoredTable()
  const entry = table[agent]
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    return {}
  }
  return entry
}

export function recordModelUsage(agent: TuiAgent, modelId: string, now: number = Date.now()): void {
  if (!modelId || typeof localStorage === 'undefined') {
    return
  }
  const key = normalizeModelFrequencyKey(agent, modelId)
  try {
    const table = readStoredTable()
    const currentAgentMap =
      table[agent] && typeof table[agent] === 'object' && !Array.isArray(table[agent])
        ? { ...table[agent] }
        : {}
    const prev = currentAgentMap[key]
    const prevCount =
      prev && typeof prev.count === 'number' && Number.isFinite(prev.count) ? prev.count : 0
    currentAgentMap[key] = {
      count: prevCount + 1,
      lastUsedAt: now
    }
    table[agent] = currentAgentMap
    localStorage.setItem(FORK_MODEL_USAGE_STORAGE_KEY, JSON.stringify(table))
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function sortModelsByUsageFrequency<T extends { frequencyKey: string }>(
  agent: TuiAgent,
  items: readonly T[],
  usageMap?: ModelUsageMap
): T[] {
  const resolved = usageMap ?? readModelUsageMap(agent)
  return items
    .map((item, index) => ({ item, index, stat: resolved[item.frequencyKey] }))
    .toSorted((a, b) => {
      const countDiff = (b.stat?.count ?? 0) - (a.stat?.count ?? 0)
      if (countDiff !== 0) {
        return countDiff
      }
      const timeDiff = (b.stat?.lastUsedAt ?? 0) - (a.stat?.lastUsedAt ?? 0)
      if (timeDiff !== 0) {
        return timeDiff
      }
      return a.index - b.index
    })
    .map((entry) => entry.item)
}
