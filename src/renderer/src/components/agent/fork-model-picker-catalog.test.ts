import { describe, expect, it } from 'vitest'
import type { AgentSessionModelCatalogResult } from '../../../../shared/agent-session/agent-session-wire'
import {
  buildQuickModelChoices,
  resolveQuickModelLaunchSessionOptions
} from './fork-model-picker-catalog'

describe('fork-model-picker-catalog', () => {
  it('aggregates antigravity leveled slugs into a single row ordered by effort level', () => {
    const catalog: AgentSessionModelCatalogResult = {
      origin: 'probe',
      fetchedAt: 1,
      models: [
        {
          id: 'gemini-4-neon-xhigh',
          label: 'Gemini Neon (XHigh)',
          isDefault: false,
          efforts: []
        },
        {
          id: 'gemini-4-neon-low',
          label: 'Gemini Neon (Low)',
          isDefault: false,
          efforts: []
        },
        {
          id: 'gemini-4-neon-medium',
          label: 'Gemini Neon (Medium)',
          isDefault: true,
          efforts: []
        },
        {
          id: 'gemini-4-neon-high',
          label: 'Gemini Neon (High)',
          isDefault: false,
          efforts: []
        },
        {
          id: 'gemini-pro-orchestrator-neon',
          label: 'Orchestrator (Neon)',
          isDefault: false,
          efforts: []
        }
      ]
    }

    const choices = buildQuickModelChoices({
      agent: 'antigravity',
      catalog,
      usageMap: {}
    })

    expect(choices).toHaveLength(2)
    expect(choices[0]).toMatchObject({
      frequencyKey: 'gemini-4-neon',
      label: 'Gemini Neon',
      defaultEffort: 'medium',
      id: 'gemini-4-neon-medium',
      isCatalogDefault: true
    })
    expect(choices[0].efforts.map((effort) => effort.value)).toEqual([
      'low',
      'medium',
      'high',
      'xhigh'
    ])
    expect(choices[0].slugByEffort).toEqual({
      low: 'gemini-4-neon-low',
      medium: 'gemini-4-neon-medium',
      high: 'gemini-4-neon-high',
      xhigh: 'gemini-4-neon-xhigh'
    })
    expect(choices[1]).toMatchObject({
      id: 'gemini-pro-orchestrator-neon',
      label: 'Orchestrator (Neon)',
      efforts: []
    })

    expect(resolveQuickModelLaunchSessionOptions('antigravity', choices[0], 'high')).toEqual({
      model: 'gemini-4-neon-high',
      effort: 'high'
    })
  })

  it('sorts codex models by usage frequency and respects configured default effort', () => {
    const catalog: AgentSessionModelCatalogResult = {
      origin: 'probe',
      fetchedAt: 1,
      models: [
        {
          id: 'gpt-6-alpha',
          label: 'GPT-6 Alpha',
          isDefault: true,
          defaultEffort: 'medium',
          efforts: [
            { value: 'low', label: 'Low' },
            { value: 'medium', label: 'Medium' },
            { value: 'high', label: 'High' }
          ]
        },
        {
          id: 'gpt-6-beta',
          label: 'GPT-6 Beta',
          isDefault: false,
          defaultEffort: 'low',
          efforts: [
            { value: 'low', label: 'Low' },
            { value: 'high', label: 'High' }
          ]
        }
      ]
    }

    const choices = buildQuickModelChoices({
      agent: 'codex',
      catalog,
      configuredDefaultEffort: 'high',
      usageMap: { 'gpt-6-beta': { count: 5, lastUsedAt: 1000 } }
    })

    expect(choices.map((item) => item.id)).toEqual(['gpt-6-beta', 'gpt-6-alpha'])
    expect(choices[0].defaultEffort).toBe('high')
    expect(resolveQuickModelLaunchSessionOptions('codex', choices[0], 'low')).toEqual({
      model: 'gpt-6-beta',
      effort: 'low'
    })
  })

  it('prefers Orca configured antigravity leveled model effort over catalog default', () => {
    const catalog: AgentSessionModelCatalogResult = {
      origin: 'probe',
      fetchedAt: 1,
      models: [
        { id: 'gemini-4-neon-low', label: 'Gemini Neon (Low)', isDefault: false, efforts: [] },
        { id: 'gemini-4-neon-medium', label: 'Gemini Neon (Medium)', isDefault: true, efforts: [] },
        { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)', isDefault: false, efforts: [] }
      ]
    }

    const choices = buildQuickModelChoices({
      agent: 'antigravity',
      catalog,
      configuredDefaultModel: 'gemini-4-neon-low',
      usageMap: {}
    })

    expect(choices[0]).toMatchObject({
      frequencyKey: 'gemini-4-neon',
      defaultEffort: 'low',
      id: 'gemini-4-neon-low',
      isConfiguredDefault: true
    })
  })
})
