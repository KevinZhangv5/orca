export type TerminalDraftAgent = 'antigravity' | 'codex'

export type ExtractedTerminalDraft = {
  text: string
  isMultiline: boolean
}

export type TerminalBufferLineLike = {
  isWrapped?: boolean
  translateToString(trimRight?: boolean): string
}

export type TerminalBufferReader = {
  buffer: {
    active: {
      length: number
      getLine(y: number): TerminalBufferLineLike | undefined
    }
  }
}

const DIVIDER_RE = /^\s*─{10,}\s*$/
const AGY_PROMPT_RE = /^\s*>\s?/
const CODEX_PROMPT_RE = /^\s*›\s?/
const CODEX_PLACEHOLDER = 'Ask Codex to do anything'
const TAIL_ROW_SCAN_LIMIT = 120
const WRAP_BACKTRACK_LIMIT = 200

function readLogicalTailLines(terminal: TerminalBufferReader): string[] {
  const buffer = terminal.buffer.active
  const total = buffer.length
  if (total <= 0) {
    return []
  }

  let start = Math.max(0, total - TAIL_ROW_SCAN_LIMIT)
  let backtracked = 0
  while (start > 0 && backtracked < WRAP_BACKTRACK_LIMIT && buffer.getLine(start)?.isWrapped) {
    start -= 1
    backtracked += 1
  }

  const logicalLines: string[] = []
  for (let i = start; i < total; i += 1) {
    const line = buffer.getLine(i)
    if (!line) {
      logicalLines.push('')
      continue
    }
    const nextIsWrapped = i + 1 < total && Boolean(buffer.getLine(i + 1)?.isWrapped)
    const text = line.translateToString(!nextIsWrapped)
    if (line.isWrapped && logicalLines.length > 0) {
      logicalLines[logicalLines.length - 1] += text
    } else {
      logicalLines.push(text)
    }
  }
  return logicalLines
}

function findBottomComposerInnerLines(logicalLines: string[]): string[] | null {
  let bottomDivider = -1
  let topDivider = -1
  for (let i = logicalLines.length - 1; i >= 0; i -= 1) {
    if (DIVIDER_RE.test(logicalLines[i])) {
      if (bottomDivider === -1) {
        bottomDivider = i
      } else {
        topDivider = i
        break
      }
    }
  }
  if (topDivider === -1 || bottomDivider <= topDivider + 1) {
    return null
  }
  return logicalLines.slice(topDivider + 1, bottomDivider)
}

export function extractTerminalComposerDraft(
  terminal: TerminalBufferReader,
  agent: TerminalDraftAgent
): ExtractedTerminalDraft {
  const innerLines = findBottomComposerInnerLines(readLogicalTailLines(terminal))
  if (!innerLines) {
    return { text: '', isMultiline: false }
  }

  const promptRe = agent === 'codex' ? CODEX_PROMPT_RE : AGY_PROMPT_RE
  const firstPromptIndex = innerLines.findIndex((line) => promptRe.test(line))
  if (firstPromptIndex === -1) {
    return { text: '', isMultiline: false }
  }

  const lines = innerLines.slice(firstPromptIndex).map((line, idx) => {
    if (idx === 0) {
      return line.replace(promptRe, '').trimEnd()
    }
    return line.trimEnd()
  })

  while (lines.length > 0 && lines.at(-1)?.length === 0) {
    lines.pop()
  }

  const text = lines.join('\n')
  const trimmed = text.trim()
  if (trimmed.length === 0) {
    return { text: '', isMultiline: false }
  }
  if (agent === 'codex' && trimmed === CODEX_PLACEHOLDER) {
    return { text: '', isMultiline: false }
  }

  return {
    text,
    isMultiline: lines.length > 1
  }
}

export function buildClearDraftSequence(draft: ExtractedTerminalDraft): string | null {
  if (draft.text.trim().length === 0) {
    return null
  }
  return draft.isMultiline ? '\x03' : '\x01\x0b'
}

export function buildRestoreDraftSequence(text: string): string | null {
  if (text.length === 0) {
    return null
  }
  const sanitized = text.replaceAll('\x1b[201~', '')
  return `\x1b[200~${sanitized}\x1b[201~`
}
