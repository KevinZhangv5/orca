import { describe, expect, it, vi } from 'vitest'
import type {
  QuickModelChoice,
  QuickModelSelection
} from '@/components/agent/fork-model-picker-catalog'
import {
  parseCodexNumberedMenuItems,
  runTerminalInPlaceModelSwitch
} from './fork-terminal-model-switch-drivers'
import type { TerminalViewportReader } from './fork-terminal-screen-waiter'

const LINE = '─'.repeat(40)

function makeMockTerminal(initialLines: string[]): {
  terminal: TerminalViewportReader
  setLines: (lines: string[]) => void
} {
  let lines = initialLines
  const listeners = new Set<() => void>()
  const terminal: TerminalViewportReader = {
    rows: 24,
    buffer: {
      active: {
        get length() {
          return lines.length
        },
        viewportY: 0,
        getLine(y: number) {
          const text = lines[y]
          if (text === undefined) {
            return undefined
          }
          return {
            translateToString: (trimRight?: boolean) => (trimRight ? text.trimEnd() : text)
          }
        }
      }
    },
    onWriteParsed(listener) {
      listeners.add(listener)
      return {
        dispose() {
          listeners.delete(listener)
        }
      }
    }
  }
  return {
    terminal,
    setLines(nextLines: string[]) {
      lines = nextLines
      for (const listener of listeners) {
        listener()
      }
    }
  }
}

const CODEX_CHOICE: QuickModelChoice = {
  id: 'gpt-5-codex',
  frequencyKey: 'gpt-5-codex',
  label: 'GPT-5 Codex',
  efforts: [
    { value: 'low', label: 'Low' },
    { value: 'high', label: 'High' },
    { value: 'max', label: 'Max' }
  ],
  defaultEffort: 'high'
}

const CODEX_SELECTION: QuickModelSelection = {
  modelId: 'gpt-5-codex',
  modelLabel: 'GPT-5 Codex',
  frequencyKey: 'gpt-5-codex',
  effort: 'max'
}

describe('fork-terminal-model-switch-drivers', () => {
  it('parses codex numbered menu items and detects the selected row', () => {
    const items = parseCodexNumberedMenuItems([
      'Select Model',
      '› 1. GPT-5 Codex   (current)',
      '  2. o4-mini',
      '  10. More reasoning options',
      'enter select  esc cancel'
    ])
    expect(items).toEqual([
      { index: 1, label: 'GPT-5 Codex   (current)', isSelected: true },
      { index: 2, label: 'o4-mini', isSelected: false },
      { index: 10, label: 'More reasoning options', isSelected: false }
    ])
  })

  it('sends double Esc and restores draft in finally when driver fails', async () => {
    vi.useFakeTimers()
    try {
      const { terminal } = makeMockTerminal([LINE, '› 未发送的草稿', LINE])
      const sent: string[] = []
      const transport = {
        sendInputImmediate(data: string) {
          sent.push(data)
          return true
        }
      }

      const promise = runTerminalInPlaceModelSwitch({
        agent: 'codex',
        terminal,
        transport,
        selection: CODEX_SELECTION,
        choice: CODEX_CHOICE
      })

      await vi.runAllTimersAsync()
      const result = await promise

      expect(result.ok).toBe(false)
      expect(result.draftRestored).toBe(true)
      expect(sent[0]).toBe('\x01\x0b')
      expect(sent.slice(-3)).toEqual(['\x1b', '\x1b', '\x1b[200~未发送的草稿\x1b[201~'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('switches codex model and expands more reasoning to press s for session-only apply', async () => {
    vi.useFakeTimers()
    try {
      const mock = makeMockTerminal([LINE, '› 草稿', LINE])
      const sent: string[] = []
      let stage: 'idle' | 'models' | 'efforts' | 'efforts-expanded' = 'idle'

      const transport = {
        sendInputImmediate(data: string) {
          sent.push(data)
          if (data === '\x01\x0b') {
            mock.setLines([LINE, '› ', LINE])
          } else if (data === '\r' && stage === 'idle') {
            stage = 'models'
            mock.setLines(['Select Model', '› 1. GPT-5 Codex', '  2. o4-mini', 'enter select'])
          } else if (data === '1' && stage === 'models') {
            stage = 'efforts'
            mock.setLines([
              'Select Reasoning Level',
              '› 1. Low',
              '  2. High',
              '  3. More reasoning options'
            ])
          } else if (data === '3' && stage === 'efforts') {
            stage = 'efforts-expanded'
            mock.setLines(['Select Reasoning Level', '› 1. Low', '  2. High', '  3. Max'])
          } else if (data === 's' && stage === 'efforts-expanded') {
            mock.setLines([LINE, '› ', LINE])
          }
          return true
        }
      }

      const promise = runTerminalInPlaceModelSwitch({
        agent: 'codex',
        terminal: mock.terminal,
        transport,
        selection: CODEX_SELECTION,
        choice: CODEX_CHOICE
      })

      await vi.runAllTimersAsync()
      const result = await promise

      expect(result).toEqual({ ok: true, draftRestored: true })
      expect(sent).toContain('s')
      expect(sent.at(-1)).toBe('\x1b[200~草稿\x1b[201~')
    } finally {
      vi.useRealTimers()
    }
  })
})
