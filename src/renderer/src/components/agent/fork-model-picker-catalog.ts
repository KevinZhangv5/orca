import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import type { AgentSessionModelCatalogResult } from '../../../../shared/agent-session/agent-session-wire'
import { getAgentSessionOptionCatalog } from '../../../../shared/agent-session/options/agent-session-option-catalog'
import {
  ANTIGRAVITY_EFFORT_LEVELS,
  parseAntigravityLevelModelId
} from '../../../../shared/agent-session/options/catalog-providers/agent-session-option-catalog-antigravity'
import type {
  CatalogModel,
  CatalogOption
} from '../../../../shared/agent-session/options/catalog-providers/agent-session-option-catalog-types'
import type { AgentSessionModelOption } from '../../../../shared/agent-session/options/model-catalog/agent-session-model-option'
import {
  normalizeModelFrequencyKey,
  sortModelsByUsageFrequency,
  type ModelUsageMap
} from './fork-model-usage-frequency'

export type QuickModelEffortOption = {
  value: string
  label: string
}

export type QuickModelChoice = {
  id: string
  frequencyKey: string
  label: string
  description?: string
  efforts: readonly QuickModelEffortOption[]
  defaultEffort?: string
  slugByEffort?: Readonly<Record<string, string>>
  isCatalogDefault?: boolean
  isConfiguredDefault?: boolean
}

export type QuickModelSelection = {
  modelId: string
  modelLabel: string
  frequencyKey: string
  effort?: string
}

export type BuildQuickModelChoicesArgs = {
  agent: TuiAgent
  catalog?: AgentSessionModelCatalogResult
  configuredDefaultModel?: string
  configuredDefaultEffort?: string
  usageMap?: ModelUsageMap
}

const ANTIGRAVITY_LABEL_LEVEL_SUFFIX = /\s*\((none|minimal|low|medium|high|xhigh|max)\)\s*$/i

const EFFORT_DISPLAY_LABELS: Readonly<Record<string, string>> = {
  none: 'None',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'XHigh',
  max: 'Max'
}

const ANTIGRAVITY_LEVEL_ORDER: ReadonlyMap<string, number> = new Map(
  ANTIGRAVITY_EFFORT_LEVELS.map((level, index) => [level, index])
)

type RawModelEntry = {
  id: string
  label: string
  description?: string
  isDefault?: boolean
  defaultEffort?: string
  efforts: QuickModelEffortOption[]
}

function stripAntigravityLevelLabelSuffix(label: string): string {
  const trimmed = label.replace(ANTIGRAVITY_LABEL_LEVEL_SUFFIX, '').trim()
  return trimmed || label
}

function formatEffortLabel(value: string, fallbackLabel?: string): string {
  const known = EFFORT_DISPLAY_LABELS[value.toLowerCase()]
  if (known) {
    return known
  }
  return fallbackLabel || value
}

function pickDefaultEffort(
  efforts: readonly QuickModelEffortOption[],
  candidates: readonly (string | undefined)[]
): string | undefined {
  if (efforts.length === 0) {
    return undefined
  }
  const values = new Set(efforts.map((effort) => effort.value))
  for (const candidate of candidates) {
    if (candidate && values.has(candidate)) {
      return candidate
    }
  }
  if (values.has('medium')) {
    return 'medium'
  }
  if (values.has('high')) {
    return 'high'
  }
  return efforts[0]?.value
}

function fromLiveModel(model: AgentSessionModelOption): RawModelEntry {
  return {
    id: model.id,
    label: model.label,
    description: model.description,
    isDefault: model.isDefault,
    defaultEffort: model.defaultEffort ?? model.declaredDefaultEffort ?? undefined,
    efforts: model.efforts.map((effort) => ({
      value: String(effort.value),
      label: formatEffortLabel(String(effort.value), effort.label)
    }))
  }
}

function findEffortCatalogOption(options: readonly CatalogOption[]): CatalogOption | undefined {
  return options.find(
    (option) =>
      (option.id === 'effort' || option.category === 'thought_level') &&
      option.kind.type === 'select'
  )
}

function fromSeedModel(model: CatalogModel): RawModelEntry {
  const effortOption = findEffortCatalogOption(model.options)
  const choices = effortOption?.kind.type === 'select' ? effortOption.kind.choices : []
  const defaultValue =
    effortOption?.kind.type === 'select' ? effortOption.kind.defaultValue : undefined
  return {
    id: model.id,
    label: model.label,
    description: model.description,
    isDefault: model.isDefault,
    defaultEffort: model.declaredDefaultEffort ?? defaultValue,
    efforts: choices.map((choice) => ({
      value: String(choice.value),
      label: formatEffortLabel(String(choice.value), choice.label)
    }))
  }
}

function resolveRawModels(
  agent: TuiAgent,
  catalog: AgentSessionModelCatalogResult | undefined
): RawModelEntry[] {
  if (catalog && catalog.origin !== 'unknown' && catalog.models.length > 0) {
    return catalog.models.map(fromLiveModel)
  }
  const seedCatalog = getAgentSessionOptionCatalog(agent)
  return seedCatalog ? seedCatalog.models.map(fromSeedModel) : []
}

function aggregateAntigravityChoices(
  rawModels: readonly RawModelEntry[],
  configuredDefaultModel?: string,
  configuredDefaultEffort?: string
): QuickModelChoice[] {
  const parsedConfiguredModel = configuredDefaultModel
    ? parseAntigravityLevelModelId(configuredDefaultModel)
    : null
  const configuredFamily =
    parsedConfiguredModel?.separator === '-' ? parsedConfiguredModel.family : configuredDefaultModel
  const configuredModelLevel =
    parsedConfiguredModel?.separator === '-' ? parsedConfiguredModel.level : undefined

  type Group = {
    family: string
    label: string
    description?: string
    isCatalogDefault: boolean
    slugByEffort: Record<string, string>
    efforts: QuickModelEffortOption[]
    catalogDefaultEffort?: string
  }
  const groups = new Map<string, Group>()
  const ordered: QuickModelChoice[] = []

  for (const row of rawModels) {
    const parsed = parseAntigravityLevelModelId(row.id)
    if (parsed && parsed.separator === '-') {
      let group = groups.get(parsed.family)
      if (!group) {
        group = {
          family: parsed.family,
          label: stripAntigravityLevelLabelSuffix(row.label),
          description: row.description,
          isCatalogDefault: false,
          slugByEffort: {},
          efforts: []
        }
        groups.set(parsed.family, group)
        ordered.push({
          id: parsed.family,
          frequencyKey: parsed.family,
          label: group.label,
          description: group.description,
          efforts: group.efforts,
          slugByEffort: group.slugByEffort
        })
      }
      if (!(parsed.level in group.slugByEffort)) {
        group.slugByEffort[parsed.level] = row.id
        group.efforts.push({
          value: parsed.level,
          label: formatEffortLabel(parsed.level)
        })
      }
      if (row.isDefault) {
        group.isCatalogDefault = true
        group.catalogDefaultEffort = parsed.level
      }
      continue
    }

    const isConfiguredModel = Boolean(
      configuredDefaultModel &&
      (row.id === configuredDefaultModel ||
        normalizeModelFrequencyKey('antigravity', row.id) === configuredFamily)
    )
    const defaultEffort = pickDefaultEffort(row.efforts, [
      configuredDefaultEffort,
      isConfiguredModel ? configuredModelLevel : undefined,
      row.defaultEffort
    ])
    ordered.push({
      id: row.id,
      frequencyKey: normalizeModelFrequencyKey('antigravity', row.id),
      label: row.label,
      description: row.description,
      efforts: row.efforts,
      defaultEffort,
      isCatalogDefault: row.isDefault,
      isConfiguredDefault: isConfiguredModel
    })
  }

  return ordered.map((choice) => {
    const group = groups.get(choice.frequencyKey)
    if (!group) {
      return choice
    }
    const sortedEfforts = group.efforts.toSorted(
      (a, b) =>
        (ANTIGRAVITY_LEVEL_ORDER.get(a.value) ?? Number.MAX_SAFE_INTEGER) -
        (ANTIGRAVITY_LEVEL_ORDER.get(b.value) ?? Number.MAX_SAFE_INTEGER)
    )
    const isConfiguredModel = Boolean(configuredFamily && group.family === configuredFamily)
    const defaultEffort = pickDefaultEffort(sortedEfforts, [
      configuredDefaultEffort,
      isConfiguredModel ? configuredModelLevel : undefined,
      group.catalogDefaultEffort
    ])
    return {
      ...choice,
      id: (defaultEffort && group.slugByEffort[defaultEffort]) || group.family,
      efforts: sortedEfforts,
      defaultEffort,
      slugByEffort: group.slugByEffort,
      isCatalogDefault: group.isCatalogDefault,
      isConfiguredDefault: isConfiguredModel
    }
  })
}

export function buildQuickModelChoices({
  agent,
  catalog,
  configuredDefaultModel,
  configuredDefaultEffort,
  usageMap
}: BuildQuickModelChoicesArgs): QuickModelChoice[] {
  const rawModels = resolveRawModels(agent, catalog)
  const merged: QuickModelChoice[] =
    agent === 'antigravity'
      ? aggregateAntigravityChoices(rawModels, configuredDefaultModel, configuredDefaultEffort)
      : rawModels.map((row) => {
          const isConfiguredModel = Boolean(
            configuredDefaultModel && row.id === configuredDefaultModel
          )
          const defaultEffort = pickDefaultEffort(row.efforts, [
            configuredDefaultEffort,
            row.defaultEffort
          ])
          return {
            id: row.id,
            frequencyKey: normalizeModelFrequencyKey(agent, row.id),
            label: row.label,
            description: row.description,
            efforts: row.efforts,
            defaultEffort,
            isCatalogDefault: row.isDefault,
            isConfiguredDefault: isConfiguredModel
          }
        })
  return sortModelsByUsageFrequency(agent, merged, usageMap)
}

export function resolveQuickModelLaunchSessionOptions(
  agent: TuiAgent,
  choice: QuickModelChoice,
  effort?: string
): Record<string, string> {
  if (agent === 'antigravity') {
    const mappedSlug = effort ? choice.slugByEffort?.[effort] : undefined
    if (mappedSlug && effort) {
      return { model: mappedSlug, effort }
    }
    return { model: choice.id, ...(effort ? { effort } : {}) }
  }
  return { model: choice.id, ...(effort ? { effort } : {}) }
}
