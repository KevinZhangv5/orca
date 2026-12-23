import type { TerminalBufferLineLike } from './fork-terminal-draft-stash'

export type TerminalViewportReader = {
  rows?: number
  buffer: {
    active: {
      viewportY?: number
      baseY?: number
      length: number
      getLine(y: number): TerminalBufferLineLike | undefined
    }
  }
  onWriteParsed?: (listener: () => void) => { dispose: () => void }
}

export type WaitForTerminalScreenOptions = {
  timeoutMs?: number
  settleMs?: number
}

const DEFAULT_FALLBACK_ROWS = 60
const DEFAULT_TIMEOUT_MS = 4000
const POLL_INTERVAL_MS = 80

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

export function readTerminalViewportLines(terminal: TerminalViewportReader): string[] {
  const buffer = terminal.buffer.active
  const total = buffer.length
  if (total <= 0) {
    return []
  }

  const rowCount = terminal.rows && terminal.rows > 0 ? terminal.rows : DEFAULT_FALLBACK_ROWS
  const rawStart = buffer.viewportY ?? buffer.baseY ?? Math.max(0, total - rowCount)
  const start = Math.max(0, Math.min(rawStart, total))
  const end = Math.min(total, start + rowCount)

  const lines: string[] = []
  for (let i = start; i < end; i += 1) {
    lines.push(buffer.getLine(i)?.translateToString(true) ?? '')
  }
  return lines
}

export async function waitForTerminalScreen(
  terminal: TerminalViewportReader,
  predicate: (lines: string[]) => boolean,
  options: WaitForTerminalScreenOptions = {}
): Promise<boolean> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const settleMs = options.settleMs ?? 0

  if (predicate(readTerminalViewportLines(terminal))) {
    if (settleMs > 0) {
      await sleep(settleMs)
    }
    return true
  }

  return new Promise<boolean>((resolve) => {
    let settled = false
    let disposable: { dispose: () => void } | undefined
    let pollTimer: ReturnType<typeof setInterval> | undefined
    let timeoutTimer: ReturnType<typeof setTimeout> | undefined

    const finish = (matched: boolean): void => {
      if (settled) {
        return
      }
      settled = true
      disposable?.dispose()
      if (pollTimer !== undefined) {
        clearInterval(pollTimer)
      }
      if (timeoutTimer !== undefined) {
        clearTimeout(timeoutTimer)
      }
      if (matched && settleMs > 0) {
        void sleep(settleMs).then(() => resolve(true))
        return
      }
      resolve(matched)
    }

    const check = (): void => {
      if (predicate(readTerminalViewportLines(terminal))) {
        finish(true)
      }
    }

    disposable = terminal.onWriteParsed?.(check)
    pollTimer = setInterval(check, POLL_INTERVAL_MS)
    timeoutTimer = setTimeout(() => finish(false), timeoutMs)
  })
}

export async function typeCharsSlowly(
  transport: { sendInputImmediate(data: string): boolean },
  text: string,
  intervalMs = 15
): Promise<boolean> {
  const chars = Array.from(text)
  for (let i = 0; i < chars.length; i += 1) {
    if (!transport.sendInputImmediate(chars[i])) {
      return false
    }
    if (intervalMs > 0 && i < chars.length - 1) {
      await sleep(intervalMs)
    }
  }
  return true
}
