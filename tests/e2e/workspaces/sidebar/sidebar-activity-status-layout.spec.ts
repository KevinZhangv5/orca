import { writeFile } from 'node:fs/promises'
import { expect, type Locator, type Page } from '@stablyai/playwright-test'
import { test } from '../../desktop/electron-fixtures/orca-app'
import { addRepoWithWorkspaces } from '../repository-fixtures/repo-with-workspaces'
import {
  ensureTerminalVisible,
  switchToWorktree,
  waitForActiveWorktree,
  waitForSessionReady
} from '../../desktop/renderer-probes/store'
import { readPaneIdentitySnapshot } from '../../terminal/layout/terminal-pane-identity'
import {
  execInTerminal,
  splitActiveTerminalPane,
  waitForPaneCount
} from '../../terminal/layout/terminal-pane-operations'

type ActivityState = 'idle' | 'working' | 'blocked'
type CountTypography = {
  fontFamily: string
  fontSize: string
  fontWeight: string
  lineHeight: string
  color: string
  textShadow: string
  fontVariantNumeric: string
}

const CASES = [
  { state: 'idle', count: 0 },
  { state: 'working', count: 1 },
  { state: 'working', count: 4 },
  { state: 'working', count: 12 },
  { state: 'working', count: 88 },
  { state: 'working', count: 99 },
  { state: 'working', count: 100 },
  { state: 'blocked', count: 1 },
  { state: 'blocked', count: 12 },
  { state: 'blocked', count: 99 },
  { state: 'blocked', count: 100 }
] as const

async function seedActivity(
  page: Page,
  worktreeId: string,
  state: ActivityState,
  count: number
): Promise<void> {
  await page.evaluate(
    ({ worktreeId, state, count }) => {
      const store = window.__store
      if (!store) {
        throw new Error('window.__store is unavailable')
      }
      const tab = store.getState().tabsByWorktree[worktreeId]?.[0]
      if (!tab) {
        throw new Error('The seeded workspace needs a terminal tab')
      }
      for (const paneKey of store.getState().agentStatusByPaneKey.keys()) {
        store.getState().removeAgentStatus(paneKey)
      }
      store.setState({ acknowledgedAgentsByPaneKey: {} })
      if (state === 'idle') {
        return
      }
      const now = Date.now()
      for (let index = 0; index < count; index += 1) {
        const leafId = `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`
        store
          .getState()
          .setAgentStatus(
            `${tab.id}:${leafId}`,
            { state, prompt: `Activity layout ${index}`, agentType: 'codex' },
            'Codex',
            { updatedAt: now, stateStartedAt: now },
            { tabId: tab.id, worktreeId, terminalHandle: `activity-layout-${index}` }
          )
      }
    },
    { worktreeId, state, count }
  )
}

async function expectActivityGeometry(
  button: Locator,
  state: ActivityState,
  count: number,
  referenceTypography: CountTypography,
  referenceLetterSpacing: string
) {
  const label = state === 'blocked' ? 'Needs You' : state === 'working' ? 'Working' : 'Idle'
  const description = button.locator(`[aria-label="${label}: ${count}"]`)
  await expect(description).toHaveText(count > 99 ? '99+' : String(count))

  const geometry = await button.evaluate((element) => {
    const descriptionId = element.getAttribute('aria-describedby')
    const description = descriptionId ? document.getElementById(descriptionId) : null
    const bell = element.querySelector('svg')
    const statusSlot = description?.firstElementChild
    const status = statusSlot?.firstElementChild
    const countSlot = description?.lastElementChild
    const countText = countSlot?.firstElementChild ?? countSlot
    if (!bell || !status || !countSlot || !countText) {
      throw new Error('Activity glyphs are missing')
    }
    const textRange = document.createRange()
    textRange.selectNodeContents(countText)
    const style = getComputedStyle(countText)
    const rect = (value: DOMRect) => ({
      left: value.left,
      right: value.right,
      top: value.top,
      bottom: value.bottom,
      width: value.width,
      height: value.height,
      centerX: value.left + value.width / 2
    })
    return {
      button: rect(element.getBoundingClientRect()),
      bell: rect(bell.getBoundingClientRect()),
      status: rect(status.getBoundingClientRect()),
      count: rect(textRange.getBoundingClientRect()),
      countSlot: rect(countSlot.getBoundingClientRect()),
      countLineBox: rect(countText.getBoundingClientRect()),
      countTypography: {
        fontFamily: style.fontFamily,
        fontSize: style.fontSize,
        fontWeight: style.fontWeight,
        lineHeight: style.lineHeight,
        color: style.color,
        textShadow: style.textShadow,
        fontVariantNumeric: style.fontVariantNumeric
      },
      letterSpacing: style.letterSpacing
    }
  })

  expect(geometry.button.width, 'The control must leave room for horizontal padding').toBe(32)
  expect(geometry.button.height, 'The control must keep its existing height').toBe(24)
  expect(
    Math.abs(geometry.status.centerX - geometry.count.centerX),
    'The status and actual count text must share a vertical axis'
  ).toBeLessThanOrEqual(0.25)
  expect(geometry.status.bottom, 'The status must clear the count').toBeLessThanOrEqual(
    geometry.countLineBox.top + 0.25
  )
  expect(geometry.bell.left, 'The bell must have horizontal padding').toBe(geometry.button.left + 4)
  expect(geometry.bell.top, 'The bell must retain its vertical position').toBe(
    geometry.button.top + 6
  )
  expect(geometry.bell.width, 'The bell must retain its existing size').toBe(12)
  expect(geometry.bell.height, 'The bell must retain its existing size').toBe(12)
  expect(geometry.countSlot.centerX, 'The count slot must retain its side column').toBe(
    geometry.button.right - 10
  )
  expect(geometry.count.width, 'The count text must be rendered').toBeGreaterThan(0)
  expect(geometry.count.width, 'Keep wider digits within a slight overhang').toBeLessThanOrEqual(
    geometry.countSlot.width + 2
  )
  expect(geometry.count.right, 'Keep text overhang within one pixel').toBeLessThanOrEqual(
    geometry.button.right + 1
  )
  expect(geometry.countTypography, 'Use the same count styling as worktree references').toEqual(
    referenceTypography
  )
  if (count > 9) {
    expect(geometry.letterSpacing, 'Keep the established spacing for multiple digits').toBe(
      referenceLetterSpacing
    )
  }
  for (const [name, glyph] of Object.entries({
    bell: geometry.bell,
    status: geometry.status,
    countSlot: geometry.countSlot
  })) {
    expect(glyph.width, `${name} must be rendered`).toBeGreaterThan(0)
    expect(glyph.left, `${name} must fit the left edge`).toBeGreaterThanOrEqual(
      geometry.button.left - 0.25
    )
    expect(glyph.right, `${name} must fit the right edge`).toBeLessThanOrEqual(
      geometry.button.right + 0.25
    )
    expect(glyph.top, `${name} must fit the top edge`).toBeGreaterThanOrEqual(
      geometry.button.top - 0.25
    )
    expect(glyph.bottom, `${name} must fit the bottom edge`).toBeLessThanOrEqual(
      geometry.button.bottom + 0.25
    )
  }
  // Range height includes unpainted font ascent; the line box owns vertical layout.
  expect(geometry.countLineBox.top).toBeGreaterThanOrEqual(geometry.button.top - 0.25)
  expect(geometry.countLineBox.bottom).toBeLessThanOrEqual(geometry.button.bottom + 0.25)
}

for (const theme of ['dark', 'light'] as const) {
  test(`activity side-column counts align with their status and preserve the control size (${theme})`, async ({
    orcaPage
  }, testInfo) => {
    await waitForSessionReady(orcaPage)
    const worktreeId = await waitForActiveWorktree(orcaPage)
    await orcaPage.evaluate(
      async ({ theme, worktreeId }) => {
        const store = window.__store
        if (!store) {
          throw new Error('window.__store is unavailable')
        }
        await store
          .getState()
          .updateSettings({ theme, uiLanguage: 'en', agentsSidebarIntroShown: true })
        store.getState().setSidebarBody('workspaces')
        store.setState({
          worktreesByRepo: Object.fromEntries(
            Object.entries(store.getState().worktreesByRepo).map(([repoId, worktrees]) => [
              repoId,
              worktrees.map((worktree) =>
                worktree.id === worktreeId
                  ? {
                      ...worktree,
                      linkedItems: Array.from({ length: 12 }, (_, index) => ({
                        provider: 'github' as const,
                        type: 'pr' as const,
                        number: index + 1
                      }))
                    }
                  : worktree
              )
            ])
          )
        })
        await document.fonts.ready
      },
      { theme, worktreeId }
    )
    await expect(orcaPage.locator('html')).toHaveClass(theme === 'dark' ? /\bdark\b/ : /\blight\b/)
    const referenceCount = orcaPage.locator('[data-reference-count]').first()
    await expect(referenceCount).toHaveText('12')
    const { referenceTypography, referenceLetterSpacing } = await referenceCount.evaluate(
      (element) => {
        const style = getComputedStyle(element)
        return {
          referenceTypography: {
            fontFamily: style.fontFamily,
            fontSize: style.fontSize,
            fontWeight: style.fontWeight,
            lineHeight: style.lineHeight,
            color: style.color,
            textShadow: style.textShadow,
            fontVariantNumeric: style.fontVariantNumeric
          },
          referenceLetterSpacing: style.letterSpacing
        }
      }
    )

    for (const sidebarBody of ['workspaces', 'agents'] as const) {
      if (sidebarBody === 'agents') {
        await orcaPage.getByRole('button', { name: 'View activity', exact: true }).click()
      }
      const button = orcaPage.getByRole('button', {
        name: sidebarBody === 'agents' ? 'Turn off activity view' : 'View activity',
        exact: true
      })
      await expect(button).toHaveAttribute('aria-pressed', String(sidebarBody === 'agents'))
      await orcaPage.mouse.move(0, 0)
      const background = await button.evaluate(
        (element) => getComputedStyle(element).backgroundColor
      )
      if (sidebarBody === 'agents') {
        expect(background, 'The selected activity control must retain a visible fill').not.toBe(
          'rgba(0, 0, 0, 0)'
        )
      } else {
        expect(background, 'The inactive activity control must stay unfilled').toBe(
          'rgba(0, 0, 0, 0)'
        )
      }
      for (const { state, count } of CASES) {
        await test.step(`${sidebarBody}: ${state} ${count}`, async () => {
          await seedActivity(orcaPage, worktreeId, state, count)
          await expectActivityGeometry(
            button,
            state,
            count,
            referenceTypography,
            referenceLetterSpacing
          )
        })
      }
      await button.screenshot({ path: testInfo.outputPath(`${theme}-${sidebarBody}.png`) })
    }
  })
}

test('activity popout shares the sidebar filter and opens with the sidebar collapsed', async ({
  orcaPage,
  electronApp
}, testInfo) => {
  await waitForSessionReady(orcaPage)
  const worktreeId = await waitForActiveWorktree(orcaPage)
  await orcaPage.evaluate(async () => {
    const state = window.__store?.getState()
    await state?.updateSettings({ uiLanguage: 'en', agentsSidebarIntroShown: true })
    state?.setSidebarWidth(220)
    state?.setSidebarOpen(true)
    state?.setSidebarBody('workspaces')
    state?.setAgentsShowSearch(true)
    await state?.setKeybindingOverride('activity.togglePopout', ['Mod+Alt+Shift+Y'])
  })
  await seedActivity(orcaPage, worktreeId, 'working', 2)
  const trigger = orcaPage.getByRole('button', { name: 'Activity popout', exact: true })
  const popout = orcaPage.getByRole('dialog', { name: 'View activity' })
  await trigger.click()
  await expect(popout.getByRole('button', { name: 'Activity layout 0', exact: true })).toBeVisible()
  await expect(
    orcaPage.getByRole('button', { name: 'View activity', exact: true })
  ).toHaveAttribute('aria-pressed', 'false')
  await orcaPage.keyboard.press('Escape')
  await expect(popout).toBeHidden()

  await orcaPage.getByRole('button', { name: 'View activity', exact: true }).click()
  await trigger.click()
  const sidebarSearch = orcaPage.getByRole('textbox', { name: 'Search', exact: true }).first()
  await popout.getByRole('textbox', { name: 'Search', exact: true }).fill('Activity layout 1')
  await expect(sidebarSearch).toHaveValue('Activity layout 1')
  await expect(
    orcaPage.getByRole('button', { name: 'Activity layout 1', exact: true })
  ).toHaveCount(2)
  await expect(
    orcaPage.getByRole('button', { name: 'Activity layout 0', exact: true })
  ).toHaveCount(0)
  await popout.getByRole('button', { name: 'Thread list options' }).click()
  await expect(orcaPage.getByRole('menuitemcheckbox', { name: 'Show search' })).toBeVisible()
  await orcaPage.keyboard.press('Escape')
  await expect(popout).toBeVisible()
  await popout.getByRole('button', { name: 'Close activity popout' }).click()
  await expect(popout).toBeHidden()
  await expect(sidebarSearch).toHaveValue('Activity layout 1')

  await orcaPage.evaluate(() => window.__store?.getState().setSidebarOpen(false))
  // Hidden CDP keystrokes bypass Electron's before-input-event listener.
  const pressShortcut = () =>
    electronApp.evaluate(({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows()[0]?.webContents
      let claimed = false
      const primaryIsMeta = process.platform === 'darwin'
      contents?.emit(
        'before-input-event',
        {
          preventDefault: () => {
            claimed = true
          }
        },
        {
          type: 'keyDown',
          code: 'KeyY',
          key: 'Y',
          meta: primaryIsMeta,
          control: !primaryIsMeta,
          alt: true,
          shift: true,
          isAutoRepeat: false
        }
      )
      return claimed
    })
  expect(await pressShortcut()).toBe(true)
  await expect(popout.getByRole('textbox', { name: 'Search', exact: true })).toHaveValue(
    'Activity layout 1'
  )
  expect(
    await electronApp.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().every((window) => !window.isVisible())
    )
  ).toBe(true)
  if (process.env.ORCA_CAPTURE_EVIDENCE === '1') {
    const cdp = await orcaPage.context().newCDPSession(orcaPage)
    try {
      for (const theme of ['light', 'dark'] as const) {
        await orcaPage.evaluate(
          (theme) => window.__store?.getState().updateSettings({ theme }),
          theme
        )
        await expect(orcaPage.locator('html')).toHaveClass(new RegExp(`\\b${theme}\\b`))
        await expect(popout).toHaveCSS('opacity', '1')
        const bounds = await popout.boundingBox()
        if (!bounds) {
          throw new Error('Activity popout geometry is unavailable')
        }
        const shot = await cdp.send('Page.captureScreenshot', {
          format: 'png',
          clip: { ...bounds, scale: 1 }
        })
        await writeFile(
          testInfo.outputPath(`activity-popout-${theme}.png`),
          Buffer.from(shot.data, 'base64')
        )
      }
    } finally {
      await cdp.detach()
    }
  }
  expect(await pressShortcut()).toBe(true)
  await expect(popout).toBeHidden()
})

test('activity popout resizes on both axes and remembers its size across projects and reload', async ({
  orcaPage,
  electronApp
}, testInfo) => {
  await waitForSessionReady(orcaPage)
  const { mainId } = await addRepoWithWorkspaces(orcaPage, testInfo, 0)
  const wideViewport = { width: 1200, height: 900 }
  await orcaPage.setViewportSize(wideViewport)
  await orcaPage.evaluate(async () => {
    const state = window.__store?.getState()
    await state?.updateSettings({ uiLanguage: 'en', agentsSidebarIntroShown: true })
    state?.setSidebarWidth(220)
    state?.setSidebarOpen(true)
  })

  const trigger = orcaPage.getByRole('button', { name: 'Activity popout', exact: true })
  const popout = orcaPage.getByRole('dialog', { name: 'View activity' })
  const resizeHandle = popout.getByRole('button', { name: 'Resize activity popout' })
  const close = popout.getByRole('button', { name: 'Close activity popout' })
  const open = async () => {
    await trigger.click()
    await expect(popout).toHaveCSS('opacity', '1')
  }
  const size = () =>
    popout.evaluate((element) => {
      const { width, height } = element.getBoundingClientRect()
      return { width, height }
    })

  await open()
  await expect.poll(size).toEqual({ width: 720, height: 600 })
  await expect(resizeHandle).toBeVisible()
  const handleBounds = await resizeHandle.boundingBox()
  if (!handleBounds) {
    throw new Error('Activity popout resize handle geometry is unavailable')
  }
  const x = handleBounds.x + handleBounds.width / 2
  const y = handleBounds.y + handleBounds.height / 2
  await orcaPage.mouse.move(x, y)
  await orcaPage.mouse.down()
  await orcaPage.mouse.move(x - 140, y - 100, { steps: 8 })
  await orcaPage.mouse.up()

  const preferredSize = { width: 580, height: 500 }
  await expect.poll(size).toEqual(preferredSize)
  await close.click()
  await expect(popout).toBeHidden()
  await open()
  await expect.poll(size).toEqual(preferredSize)

  const narrowViewport = { width: 500, height: 380 }
  await orcaPage.setViewportSize(narrowViewport)
  await expect
    .poll(async () => {
      const bounds = await popout.boundingBox()
      return Boolean(
        bounds &&
        bounds.x >= 0 &&
        bounds.y >= 0 &&
        bounds.x + bounds.width <= narrowViewport.width &&
        bounds.y + bounds.height <= narrowViewport.height
      )
    })
    .toBe(true)
  await orcaPage.setViewportSize(wideViewport)
  await expect.poll(size).toEqual(preferredSize)

  await close.click()
  await orcaPage.evaluate((id) => window.__store?.getState().setActiveWorktree(id), mainId)
  await expect
    .poll(() => orcaPage.evaluate(() => window.__store?.getState().activeWorktreeId))
    .toBe(mainId)
  await open()
  await expect.poll(size).toEqual(preferredSize)

  await orcaPage.reload()
  await waitForSessionReady(orcaPage)
  await open()
  await expect.poll(size).toEqual(preferredSize)
  expect(
    await electronApp.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().every((window) => !window.isVisible())
    )
  ).toBe(true)
})

test('activity quotes share the row header and quick reply writes to the selected background pane', async ({
  orcaPage,
  electronApp
}, testInfo) => {
  test.skip(process.platform === 'win32', 'This terminal fixture uses POSIX shell commands')
  await waitForSessionReady(orcaPage)
  const originalId = await waitForActiveWorktree(orcaPage)
  const { mainId: targetId } = await addRepoWithWorkspaces(orcaPage, testInfo, 0)
  await orcaPage.setViewportSize({ width: 900, height: 650 })
  await orcaPage.evaluate(async () => {
    const state = window.__store!.getState()
    state.markCodexTerminalServerIsolationNoticeSeen()
    await state.updateSettings({ uiLanguage: 'en', agentsSidebarIntroShown: true })
    state.setSidebarWidth(360)
    state.setSidebarOpen(true)
    state.setSidebarBody('agents')
    state.setAgentsShowSearch(true)
    state.setAgentsGroupBy('status')
  })

  await switchToWorktree(orcaPage, targetId)
  await ensureTerminalVisible(orcaPage)
  await waitForPaneCount(orcaPage, 1)
  await splitActiveTerminalPane(orcaPage, 'vertical')
  await waitForPaneCount(orcaPage, 2)
  const readyPanes = async () => {
    const snapshot = await readPaneIdentitySnapshot(orcaPage)
    return snapshot?.panes.length === 2 &&
      snapshot.panes.every(({ leafId }) => snapshot.ptyIdsByLeafId[leafId])
      ? snapshot
      : null
  }
  await expect.poll(readyPanes).not.toBeNull()
  const snapshot = (await readyPanes())!
  const target = snapshot.panes[0]!
  const sibling = snapshot.panes[1]!
  const ptyId = snapshot.ptyIdsByLeafId[target.leafId]!
  await execInTerminal(
    orcaPage,
    ptyId,
    'for n in $(seq 1 80); do printf \'reply-history-%s\\n\' "$n"; done'
  )
  await execInTerminal(
    orcaPage,
    snapshot.ptyIdsByLeafId[sibling.leafId]!,
    "printf 'other-pane-%s\\n' ready"
  )
  await expect
    .poll(() =>
      orcaPage.evaluate(
        ({ tabId, leafId }) => {
          const pane = window.__paneManagers
            ?.get(tabId)
            ?.getPanes()
            .find((candidate) => candidate.leafId === leafId)
          return pane?.serializeAddon?.serialize().includes('reply-history-80')
        },
        { tabId: snapshot.tabId, leafId: target.leafId }
      )
    )
    .toBe(true)

  await switchToWorktree(orcaPage, originalId)
  await ensureTerminalVisible(orcaPage)
  const readSelection = () =>
    orcaPage.evaluate(() => {
      const state = window.__store!.getState()
      const tabId = state.activeTabId
      return {
        workspace: state.activeWorktreeId,
        tab: tabId,
        leaf: tabId ? state.terminalLayoutsByTabId[tabId]?.activeLeafId : undefined
      }
    })
  const originalSelection = await readSelection()
  expect(originalSelection.workspace).toBe(originalId)
  const paneKey = `${snapshot.tabId}:${target.leafId}`
  await orcaPage.evaluate(
    ({ targetId, tabId, paneKey }) => {
      const state = window.__store!.getState()
      const now = Date.now()
      const report = (key: string, prompt: string, updatedAt: number, message?: string) =>
        state.setAgentStatus(
          key,
          { state: 'done', prompt, agentType: 'codex', lastAssistantMessage: message },
          'Codex',
          { updatedAt, stateStartedAt: updatedAt },
          { tabId, worktreeId: targetId }
        )
      report(
        paneKey,
        'Activity reply target',
        now - 500,
        'Activity reply **summary** with a second line for this terminal session.'
      )
      for (let index = 0; index < 20; index += 1) {
        const leafId = `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`
        report(`${tabId}:${leafId}`, `Activity reply unavailable ${index}`, now - index * 200)
      }
    },
    { targetId, tabId: snapshot.tabId, paneKey }
  )

  const title = 'Activity reply target'
  const trigger = orcaPage.getByRole('button', { name: 'Activity popout', exact: true })
  const popout = orcaPage.getByRole('dialog', { name: 'View activity' })
  const sidebarRow = orcaPage.getByRole('listitem', { name: title, exact: true })
  await expect(sidebarRow).toBeVisible()
  await expect(sidebarRow.getByRole('button', { name: 'Quick reply' })).toHaveCount(0)

  // Measure the two real rows at equal widths, independently of their viewport chrome.
  const measureHeader = (row: Locator) =>
    row.evaluate((element) => {
      if (!(element instanceof HTMLElement)) {
        throw new Error('Activity row element is missing')
      }
      const previousWidth = element.style.width
      element.style.width = '320px'
      try {
        const rowBounds = element.getBoundingClientRect()
        const header = element.querySelector('button[aria-keyshortcuts="Enter Space"]')
        const icon = element.firstElementChild?.firstElementChild
        if (!header || !icon || header.children.length !== 2) {
          throw new Error('Activity row header is missing')
        }
        return [icon, header, ...header.children].map((part) => {
          const { x, y, width, height } = part.getBoundingClientRect()
          const { fontSize, fontWeight, lineHeight, textOverflow } = getComputedStyle(part)
          return {
            x: x - rowBounds.x,
            y: y - rowBounds.y,
            width,
            height,
            fontSize,
            fontWeight,
            lineHeight,
            textOverflow
          }
        })
      } finally {
        element.style.width = previousWidth
      }
    })
  const sidebarHeader = await measureHeader(sidebarRow)
  await expect(
    sidebarRow.locator('.line-clamp-2').getByText('summary', { exact: true })
  ).toBeVisible()

  await trigger.click()
  await expect(popout).toHaveCSS('opacity', '1')
  const search = popout.getByRole('textbox', { name: 'Search', exact: true })
  await search.fill('Activity reply')
  const replyRow = popout.getByRole('listitem', { name: title, exact: true })
  const quote = replyRow.locator('.line-clamp-2')
  expect(await measureHeader(replyRow)).toEqual(sidebarHeader)
  for (const theme of ['light', 'dark'] as const) {
    await orcaPage.evaluate((theme) => window.__store!.getState().updateSettings({ theme }), theme)
    await expect(orcaPage.locator('html')).toHaveClass(new RegExp(`\\b${theme}\\b`))
    await expect(quote).toHaveCSS('border-left-width', '2px')
    await expect(quote).toHaveCSS('padding-left', '9px')
    await expect(quote).toHaveCSS('font-size', '12px')
    await expect(quote).toHaveCSS('line-height', '20px')
    await expect(quote).toHaveCSS('-webkit-line-clamp', '2')
  }

  const unavailable = popout.getByRole('listitem', {
    name: 'Activity reply unavailable 0',
    exact: true
  })
  await expect(unavailable.getByRole('button', { name: 'Quick reply' })).toHaveCount(0)
  await unavailable.getByRole('button', { name: 'Activity reply unavailable 0' }).press('Enter')
  await expect(popout).toBeVisible()
  // Opening a retained row may reveal its workspace. Restore the original selection before replying.
  await switchToWorktree(orcaPage, originalId)
  await expect.poll(readSelection).toEqual(originalSelection)

  const scroller = popout.locator('[data-activity-virtual-list]').locator('..')
  await scroller.evaluate((element) => {
    element.scrollTop = 72
  })
  const quickReply = replyRow.getByRole('button', { name: 'Quick reply' })
  await quickReply.scrollIntoViewIfNeeded()
  const listScroll = await scroller.evaluate((element) => element.scrollTop)
  expect(listScroll).toBeGreaterThan(0)
  await quickReply.press('Enter')
  const terminal = orcaPage.getByRole('dialog', { name: 'main', exact: true })
  const terminalInput = terminal.locator('.xterm-helper-textarea')
  const terminalRows = terminal.locator('.xterm-rows')
  await expect(terminalInput).toBeFocused()
  await expect(terminalRows).toContainText('reply-history-80')
  await expect(terminalRows).not.toContainText('other-pane-ready')
  await expect.poll(readSelection).toEqual(originalSelection)
  await terminal.locator('.xterm-screen').hover()
  await orcaPage.mouse.wheel(0, -500)
  await expect(terminalRows).not.toContainText('reply-history-80')
  await orcaPage.mouse.wheel(0, 500)
  await expect(terminalRows).toContainText('reply-history-80')
  await terminal.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(terminal).toBeHidden()
  await expect(search).toHaveValue('Activity reply')
  await expect(quickReply).toBeFocused()
  expect(await scroller.evaluate((element) => element.scrollTop)).toBe(listScroll)

  await replyRow.getByRole('button', { name: title, exact: true }).press('Enter')
  await expect(popout).toBeHidden()
  const focusedPane = orcaPage.locator(
    `.pane[data-leaf-id="${target.leafId}"] .xterm-helper-textarea`
  )
  await expect(focusedPane).toBeFocused()
  await expect
    .poll(readSelection)
    .toMatchObject({ workspace: targetId, tab: snapshot.tabId, leaf: target.leafId })

  await switchToWorktree(orcaPage, originalId)
  await expect.poll(readSelection).toEqual(originalSelection)
  await trigger.click()
  await quickReply.click()
  await expect(terminalInput).toBeFocused()
  await orcaPage.keyboard.type("printf 'ACTIVITY-REPLY-%s\\n' confirmed")
  await terminalInput.press('Enter')
  await expect(terminalRows).toContainText('ACTIVITY-REPLY-confirmed')
  await expect(terminalInput).toBeFocused()
  await expect.poll(readSelection).toEqual(originalSelection)
  await terminalInput.press('Escape')
  await expect(terminal).toBeVisible()
  await orcaPage.evaluate(
    ({ targetId, tabId, paneKey }) => {
      const now = Date.now()
      window
        .__store!.getState()
        .setAgentStatus(
          paneKey,
          { state: 'working', prompt: 'Activity reply target', agentType: 'codex' },
          'Codex',
          { updatedAt: now, stateStartedAt: now },
          { tabId, worktreeId: targetId }
        )
    },
    { targetId, tabId: snapshot.tabId, paneKey }
  )
  await expect(terminalInput).toBeFocused()
  await expect(terminalRows).toContainText('ACTIVITY-REPLY-confirmed')
  await expect.poll(readSelection).toEqual(originalSelection)
  await terminal.getByRole('button', { name: 'Open worktree' }).click()
  await expect(terminal).toBeHidden()
  await expect(popout).toBeHidden()
  await expect(focusedPane).toBeFocused()
  expect(
    await electronApp.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().every((window) => !window.isVisible())
    )
  ).toBe(true)
})

test('single-worktree project titles activate and honor the card’s Agent setting', async ({
  orcaPage
}, testInfo) => {
  await waitForSessionReady(orcaPage)
  const originalId = await waitForActiveWorktree(orcaPage)
  const { repoId, mainId } = await addRepoWithWorkspaces(orcaPage, testInfo, 0)
  await orcaPage.evaluate(async () => {
    const state = window.__store?.getState()
    await state?.updateSettings({
      uiLanguage: 'en',
      compactWorktreeCards: false,
      experimentalNewWorktreeCardStyle: false
    })
    state?.setSidebarBody('workspaces')
    state?.setSidebarOpen(true)
    state?.setGroupBy('repo')
    state?.setWorktreeCardProperties(['inline-agents'])
  })
  const project = orcaPage.locator(`[role="option"][data-repo-header-id=${JSON.stringify(repoId)}]`)
  await expect(project).toBeVisible()
  await expect(project).not.toHaveAttribute('aria-expanded')
  await project.press('Enter')
  await expect(project).toHaveAttribute('aria-current', 'page')
  await expect(project).toHaveAttribute('data-worktree-id', mainId)
  await expect
    .poll(() =>
      orcaPage.evaluate((id) => window.__store?.getState().tabsByWorktree[id]?.length ?? 0, mainId)
    )
    .toBeGreaterThan(0)
  await seedActivity(orcaPage, mainId, 'working', 1)
  const projectRow = project.locator('xpath=ancestor::*[@data-worktree-virtual-row]')
  await expect(projectRow.getByText('Activity layout 0')).toBeVisible()
  await orcaPage.evaluate(() =>
    window.__store?.getState().updateSettings({ compactWorktreeCards: true })
  )
  await expect(projectRow.getByText('Activity layout 0')).toBeHidden()

  await orcaPage.evaluate((id) => window.__store?.getState().setActiveWorktree(id), originalId)
  await expect(project).not.toHaveAttribute('aria-current')
  await project.press('Space')
  await expect(project).toHaveAttribute('aria-current', 'page')
})
