import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  FORK_MODEL_USAGE_STORAGE_KEY,
  normalizeModelFrequencyKey,
  readModelUsageMap,
  recordModelUsage,
  sortModelsByUsageFrequency
} from './fork-model-usage-frequency'

function installMemoryStorage(): {
  getItem: (k: string) => string | null
  setItem: (k: string, v: string) => void
  clear: () => void
} {
  const map = new Map<string, string>()
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v)
    },
    clear: () => {
      map.clear()
    }
  }
}

describe('fork-model-usage-frequency', () => {
  const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: installMemoryStorage()
    })
  })

  afterEach(() => {
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorage)
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage')
    }
  })

  it('normalizes antigravity dash-leveled model ids to their family', () => {
    expect(normalizeModelFrequencyKey('antigravity', 'gemini-4-neon-high')).toBe('gemini-4-neon')
    expect(normalizeModelFrequencyKey('antigravity', 'gemini-4-neon-medium')).toBe('gemini-4-neon')
    expect(normalizeModelFrequencyKey('antigravity', 'gemini-pro-orchestrator-neon')).toBe(
      'gemini-pro-orchestrator-neon'
    )
    expect(normalizeModelFrequencyKey('antigravity', 'gateway/model:high')).toBe(
      'gateway/model:high'
    )
    expect(normalizeModelFrequencyKey('codex', 'gpt-6-high')).toBe('gpt-6-high')
  })

  it('aggregates counts across antigravity effort variants', () => {
    recordModelUsage('antigravity', 'gemini-4-neon-high', 100)
    recordModelUsage('antigravity', 'gemini-4-neon-medium', 200)
    const map = readModelUsageMap('antigravity')
    expect(map['gemini-4-neon']).toEqual({ count: 2, lastUsedAt: 200 })
  })

  it('sorts by count desc, then lastUsedAt desc, then original catalog order', () => {
    const items = [
      { id: 'a', frequencyKey: 'a' },
      { id: 'b', frequencyKey: 'b' },
      { id: 'c', frequencyKey: 'c' },
      { id: 'd', frequencyKey: 'd' }
    ]
    const sorted = sortModelsByUsageFrequency('codex', items, {
      c: { count: 1, lastUsedAt: 500 },
      b: { count: 3, lastUsedAt: 100 },
      d: { count: 1, lastUsedAt: 900 }
    })
    expect(sorted.map((item) => item.id)).toEqual(['b', 'd', 'c', 'a'])
  })

  it('survives corrupted JSON in localStorage', () => {
    localStorage.setItem(FORK_MODEL_USAGE_STORAGE_KEY, '{not-json')
    expect(readModelUsageMap('codex')).toEqual({})
  })
})
