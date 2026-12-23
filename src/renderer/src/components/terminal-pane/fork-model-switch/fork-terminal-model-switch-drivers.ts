import type {
  QuickModelChoice,
  QuickModelSelection
} from '@/components/agent/fork-model-picker-catalog'
import {
  buildClearDraftSequence,
  buildRestoreDraftSequence,
  extractTerminalComposerDraft,
  type TerminalDraftAgent
} from './fork-terminal-draft-stash'
import {
  readTerminalViewportLines,
  sleep,
  typeCharsSlowly,
  waitForTerminalScreen,
  type TerminalViewportReader
} from './fork-terminal-screen-waiter'

export type TerminalModelSwitchAgent = TerminalDraftAgent
export type TerminalModelSwitchTransport = { sendInputImmediate(data: string): boolean }
export type TerminalModelSwitchContext = {
  agent: TerminalModelSwitchAgent
  terminal: TerminalViewportReader
  transport: TerminalModelSwitchTransport
  selection: QuickModelSelection
  choice: QuickModelChoice
}
export type TerminalModelSwitchResult =
  | { ok: true; draftRestored?: boolean }
  | { ok: false; reason: string; draftRestored: boolean }
export type CodexNumberedMenuItem = { index: number; label: string; isSelected: boolean }
type ModelSwitchDriver = (ctx: TerminalModelSwitchContext) => Promise<TerminalModelSwitchResult>

const NUMBERED_MENU_ITEM_RE = /^\s*([›>])?\s*(\d+)\.\s+(.+)$/
const ARROW_STEP_MS = 40
const CLEANUP_ESC_GAP_MS = 120
const RESTORE_DRAFT_DELAY_MS = 120

export function parseCodexNumberedMenuItems(lines: string[]): CodexNumberedMenuItem[] {
  const items: CodexNumberedMenuItem[] = []
  for (const line of lines) {
    const match = NUMBERED_MENU_ITEM_RE.exec(line)
    if (!match) {
      continue
    }
    items.push({
      isSelected: Boolean(match[1]),
      index: Number.parseInt(match[2], 10),
      label: match[3].trim()
    })
  }
  return items
}

function normalizeMatchText(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '')
}

function stripTrailingParenthetical(label: string): string {
  return label.replace(/\s*\([^)]*\)\s*$/, '').trim()
}

function findMatchingMenuItem(
  items: CodexNumberedMenuItem[],
  candidates: string[]
): CodexNumberedMenuItem | undefined {
  const normalized = candidates.map((c) => normalizeMatchText(c)).filter(Boolean)
  for (const candidate of normalized) {
    const exact = items.find((item) => normalizeMatchText(item.label) === candidate)
    if (exact) {
      return exact
    }
  }
  for (const candidate of normalized) {
    const partial = items.find((item) => {
      const label = normalizeMatchText(item.label)
      return label.includes(candidate) || candidate.includes(label)
    })
    if (partial) {
      return partial
    }
  }
  return undefined
}

async function moveCodexMenuCursor(
  transport: TerminalModelSwitchTransport,
  items: CodexNumberedMenuItem[],
  targetIndex: number
): Promise<boolean> {
  const currentIndex = items.find((item) => item.isSelected)?.index ?? items[0]?.index ?? 1
  const delta = targetIndex - currentIndex
  if (delta === 0) {
    return true
  }
  const key = delta > 0 ? '\x1b[B' : '\x1b[A'
  const steps = Math.abs(delta)
  for (let i = 0; i < steps; i += 1) {
    if (!transport.sendInputImmediate(key)) {
      return false
    }
    await sleep(ARROW_STEP_MS)
  }
  return true
}

async function activateCodexMenuItem(
  transport: TerminalModelSwitchTransport,
  items: CodexNumberedMenuItem[],
  target: CodexNumberedMenuItem
): Promise<boolean> {
  if (target.index >= 1 && target.index <= 9) {
    return transport.sendInputImmediate(String(target.index))
  }
  if (!(await moveCodexMenuCursor(transport, items, target.index))) {
    return false
  }
  return transport.sendInputImmediate('\r')
}

const fail = (reason: string): TerminalModelSwitchResult => ({
  ok: false,
  reason,
  draftRestored: false
})

async function runAntigravityModelSwitch(
  ctx: TerminalModelSwitchContext
): Promise<TerminalModelSwitchResult> {
  const { terminal, transport, selection, choice } = ctx
  const matchLine = (
    pred: (line: string) => boolean,
    timeoutMs: number,
    settleMs = 0
  ): Promise<boolean> =>
    waitForTerminalScreen(terminal, (lines) => lines.some(pred), { timeoutMs, settleMs })
  if (!transport.sendInputImmediate('/model\r')) {
    return fail('无法发送 /model 指令')
  }
  if (!(await matchLine((l) => l.includes('Keyboard:') || l.includes('Navigate'), 3000, 60))) {
    return fail('等待 Antigravity 模型选择器打开超时')
  }
  const familyQuery = stripTrailingParenthetical(choice.label || selection.modelLabel)
  if (familyQuery) {
    if (!(await typeCharsSlowly(transport, familyQuery, 10))) {
      return fail('输入模型过滤词失败')
    }
    await sleep(120)
  }
  if (!transport.sendInputImmediate('\r')) {
    return fail('确认模型选择失败')
  }
  if (!(await matchLine((l) => l.includes('Model set to'), 3000))) {
    return fail('等待模型切换确认超时')
  }
  if (selection.effort) {
    await sleep(100)
    if (!transport.sendInputImmediate(`/effort ${selection.effort}\r`)) {
      return fail('无法发送 /effort 指令')
    }
    if (!(await matchLine((l) => l.includes('Effort set to'), 3000))) {
      return fail('等待 Effort 切换确认超时')
    }
  }
  return { ok: true }
}

async function runCodexModelSwitch(
  ctx: TerminalModelSwitchContext
): Promise<TerminalModelSwitchResult> {
  const { terminal, transport, selection, choice } = ctx
  if (!(await typeCharsSlowly(transport, '/model', 15))) {
    return fail('无法输入 /model 指令')
  }
  await sleep(60)
  if (!transport.sendInputImmediate('\r')) {
    return fail('无法提交 /model 指令')
  }
  const opened = await waitForTerminalScreen(
    terminal,
    (lines) => lines.some((line) => line.toLowerCase().includes('enter select')),
    { timeoutMs: 3000, settleMs: 60 }
  )
  if (!opened) {
    return fail('等待 Codex 模型选择器打开超时')
  }
  const modelItems = parseCodexNumberedMenuItems(readTerminalViewportLines(terminal))
  const modelItem = findMatchingMenuItem(modelItems, [
    selection.modelId,
    choice.id,
    selection.modelLabel,
    choice.label,
    stripTrailingParenthetical(choice.label)
  ])
  if (!modelItem) {
    return fail('未在 Codex 模型列表中找到目标模型')
  }
  if (!(await activateCodexMenuItem(transport, modelItems, modelItem))) {
    return fail('选择 Codex 目标模型失败')
  }
  const effortMenuOpened = await waitForTerminalScreen(
    terminal,
    (lines) => lines.some((line) => line.toLowerCase().includes('select reasoning level')),
    { timeoutMs: 3000, settleMs: 60 }
  )
  if (!effortMenuOpened) {
    return fail('等待 Codex 推理等级菜单超时')
  }
  const desiredEffort = selection.effort ?? choice.defaultEffort
  if (!desiredEffort) {
    return fail('缺少目标推理等级参数')
  }
  const effortLabel = choice.efforts.find((item) => item.value === desiredEffort)?.label
  const effortCandidates = effortLabel ? [desiredEffort, effortLabel] : [desiredEffort]
  let effortItems = parseCodexNumberedMenuItems(readTerminalViewportLines(terminal))
  let effortItem = findMatchingMenuItem(effortItems, effortCandidates)
  if (!effortItem) {
    const moreItem = effortItems.find((item) => item.label.toLowerCase().includes('more reasoning'))
    if (moreItem) {
      const previousSnapshot = readTerminalViewportLines(terminal).join('\n')
      if (!(await activateCodexMenuItem(transport, effortItems, moreItem))) {
        return fail('展开更多推理等级失败')
      }
      await waitForTerminalScreen(
        terminal,
        (lines) =>
          Boolean(findMatchingMenuItem(parseCodexNumberedMenuItems(lines), effortCandidates)) ||
          lines.join('\n') !== previousSnapshot,
        { timeoutMs: 2000, settleMs: 60 }
      )
      effortItems = parseCodexNumberedMenuItems(readTerminalViewportLines(terminal))
      effortItem = findMatchingMenuItem(effortItems, effortCandidates)
    }
  }
  if (!effortItem) {
    return fail('未在 Codex 推理等级列表中找到目标档位')
  }
  if (!(await moveCodexMenuCursor(transport, effortItems, effortItem.index))) {
    return fail('移动 Codex 推理等级光标失败')
  }
  // 's' applies the selection to the current session only in Codex.
  if (!transport.sendInputImmediate('s')) {
    return fail('确认 Codex 当前会话模型失败')
  }
  const closed = await waitForTerminalScreen(
    terminal,
    (lines) => {
      const text = lines.join('\n').toLowerCase()
      return !text.includes('select reasoning level') && !text.includes('enter select')
    },
    { timeoutMs: 2500 }
  )
  return closed ? { ok: true } : fail('等待 Codex 菜单关闭超时')
}

const DRIVERS: Record<TerminalModelSwitchAgent, ModelSwitchDriver> = {
  antigravity: runAntigravityModelSwitch,
  codex: runCodexModelSwitch
}

export async function runTerminalInPlaceModelSwitch(
  ctx: TerminalModelSwitchContext
): Promise<TerminalModelSwitchResult> {
  const driver = DRIVERS[ctx.agent]
  if (!driver) {
    return { ok: false, reason: `不支持的终端 Agent: ${ctx.agent}`, draftRestored: false }
  }

  const draft = extractTerminalComposerDraft(ctx.terminal, ctx.agent)
  let result: TerminalModelSwitchResult = {
    ok: false,
    reason: '模型切换失败',
    draftRestored: false
  }
  let failed = false

  try {
    if (draft.text) {
      const clearSeq = buildClearDraftSequence(draft)
      if (clearSeq) {
        ctx.transport.sendInputImmediate(clearSeq)
        await waitForTerminalScreen(
          ctx.terminal,
          () => extractTerminalComposerDraft(ctx.terminal, ctx.agent).text === '',
          { timeoutMs: 500 }
        )
      }
    }
    result = await driver(ctx)
    failed = !result.ok
  } catch (error) {
    failed = true
    result = {
      ok: false,
      reason: error instanceof Error ? error.message : String(error),
      draftRestored: false
    }
  } finally {
    if (failed) {
      ctx.transport.sendInputImmediate('\x1b')
      await sleep(CLEANUP_ESC_GAP_MS)
      ctx.transport.sendInputImmediate('\x1b')
    }
    if (draft.text) {
      await sleep(RESTORE_DRAFT_DELAY_MS)
      const restoreSeq = buildRestoreDraftSequence(draft.text)
      if (restoreSeq) {
        const restored = ctx.transport.sendInputImmediate(restoreSeq)
        result = { ...result, draftRestored: restored }
      }
    }
  }

  return result
}
