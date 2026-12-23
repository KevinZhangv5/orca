import { describe, expect, it } from 'vitest'
import {
  buildClearDraftSequence,
  buildRestoreDraftSequence,
  extractTerminalComposerDraft,
  type TerminalBufferLineLike,
  type TerminalBufferReader
} from './fork-terminal-draft-stash'

type MockRow = {
  text: string
  isWrapped?: boolean
}

function makeTerminal(rows: (string | MockRow)[]): TerminalBufferReader {
  const normalized: MockRow[] = rows.map((row) => (typeof row === 'string' ? { text: row } : row))
  return {
    buffer: {
      active: {
        length: normalized.length,
        getLine(y: number): TerminalBufferLineLike | undefined {
          const item = normalized[y]
          if (!item) {
            return undefined
          }
          return {
            isWrapped: item.isWrapped,
            translateToString(trimRight?: boolean) {
              return trimRight ? item.text.trimEnd() : item.text
            }
          }
        }
      }
    }
  }
}

const LINE = '─'.repeat(40)

describe('fork-terminal-draft-stash', () => {
  it('extracts single-line antigravity draft with Chinese text', () => {
    const term = makeTerminal(['some output', LINE, '> 帮我排查这个报错   ', LINE, 'status bar'])
    const draft = extractTerminalComposerDraft(term, 'antigravity')
    expect(draft).toEqual({ text: '帮我排查这个报错', isMultiline: false })
    expect(buildClearDraftSequence(draft)).toBe('\x01\x0b')
    expect(buildRestoreDraftSequence(draft.text)).toBe('\x1b[200~帮我排查这个报错\x1b[201~')
  })

  it('extracts multiline draft and uses Ctrl+C to clear', () => {
    const term = makeTerminal([LINE, '› 第一行内容', '第二行内容', '第三行', LINE])
    const draft = extractTerminalComposerDraft(term, 'codex')
    expect(draft).toEqual({ text: '第一行内容\n第二行内容\n第三行', isMultiline: true })
    expect(buildClearDraftSequence(draft)).toBe('\x03')
  })

  it('merges soft-wrapped lines without forcing multiline', () => {
    const term = makeTerminal([
      LINE,
      { text: '> 这是一段很长的中文提示词需要' },
      { text: '自动软换行继续输入', isWrapped: true },
      LINE
    ])
    const draft = extractTerminalComposerDraft(term, 'antigravity')
    expect(draft).toEqual({
      text: '这是一段很长的中文提示词需要自动软换行继续输入',
      isMultiline: false
    })
    expect(buildClearDraftSequence(draft)).toBe('\x01\x0b')
  })

  it('filters codex empty-state placeholder and never emits Ctrl+C for empty draft', () => {
    const term = makeTerminal([LINE, '› Ask Codex to do anything', LINE])
    const draft = extractTerminalComposerDraft(term, 'codex')
    expect(draft).toEqual({ text: '', isMultiline: false })
    expect(buildClearDraftSequence(draft)).toBeNull()
    expect(buildRestoreDraftSequence(draft.text)).toBeNull()
  })

  it('returns empty draft when no composer dividers are present', () => {
    const term = makeTerminal(['> not a composer', 'normal output'])
    const draft = extractTerminalComposerDraft(term, 'antigravity')
    expect(draft).toEqual({ text: '', isMultiline: false })
    expect(buildClearDraftSequence(draft)).toBeNull()
  })
})
