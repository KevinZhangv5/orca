/**
 * E2E for the File Explorer's selectable sort order.
 *
 * Covers the one thing unit tests mock away: that a listing crossing the real
 * renderer → preload → main → fs path actually arrives with timestamps. Without
 * them every time sort silently degrades to name order, and no unit test would
 * notice. Ordering itself is unit-tested in file-explorer-sort.test.ts.
 */

import { expect } from '@stablyai/playwright-test'
import { test } from './desktop/electron-fixtures/orca-app'
import {
  waitForSessionReady,
  waitForActiveWorktree,
  getActiveWorktreeId
} from './desktop/renderer-probes/store'
import { openFileExplorer } from './editor/file-explorer/file-explorer'

test.describe('file explorer sort', () => {
  test('real listings carry timestamps and the sort setting round-trips', async ({ orcaPage }) => {
    await waitForSessionReady(orcaPage)
    await waitForActiveWorktree(orcaPage)
    const worktreeId = await getActiveWorktreeId(orcaPage)
    expect(worktreeId).toBeTruthy()

    await openFileExplorer(orcaPage)

    const worktreePath = await orcaPage.evaluate(() => {
      const state = window.__store?.getState()
      const id = state?.activeWorktreeId
      const all = Object.values(state?.worktreesByRepo ?? {}).flat()
      return all.find((worktree) => worktree.id === id)?.path ?? null
    })
    expect(worktreePath).toBeTruthy()

    const listing = await orcaPage.evaluate(
      async (root) => window.api.fs.readDir({ dirPath: root }),
      worktreePath!
    )
    expect(listing.length).toBeGreaterThan(0)

    const files = listing.filter((entry) => !entry.isDirectory)
    expect(files.length).toBeGreaterThan(0)
    for (const file of files) {
      expect(file.mtimeMs, `${file.name} mtimeMs`).toBeGreaterThan(0)
    }
    // macOS APFS always reports a birth time; a listing without one here would
    // mean the stat path dropped it rather than the platform lacking it.
    if (process.platform === 'darwin') {
      for (const file of files) {
        expect(file.birthtimeMs, `${file.name} birthtimeMs`).toBeGreaterThan(0)
      }
    }

    await orcaPage.evaluate((id) => {
      window.__store?.getState().setFileExplorerSortForWorktree(id, {
        key: 'modified',
        direction: 'desc'
      })
    }, worktreeId!)
    await expect
      .poll(async () =>
        orcaPage.evaluate((id) => {
          const sort = window.__store?.getState().fileExplorerSortByWorktree?.[id]
          return sort ? `${sort.key}:${sort.direction}` : null
        }, worktreeId!)
      )
      .toBe('modified:desc')

    // Back to the default: the store drops the entry rather than persisting a no-op.
    await orcaPage.evaluate((id) => {
      window.__store?.getState().setFileExplorerSortForWorktree(id, {
        key: 'name',
        direction: 'asc'
      })
    }, worktreeId!)
    await expect
      .poll(async () =>
        orcaPage.evaluate(
          (id) => window.__store?.getState().fileExplorerSortByWorktree?.[id] ?? null,
          worktreeId!
        )
      )
      .toBeNull()
  })

  test('the explorer overflow menu offers grouped and mixed name sorts alongside date sorts', async ({
    orcaPage
  }) => {
    await waitForSessionReady(orcaPage)
    await waitForActiveWorktree(orcaPage)
    await openFileExplorer(orcaPage)

    await orcaPage.evaluate(() => window.__store?.getState().updateSettings({ uiLanguage: 'zh' }))
    await orcaPage.getByRole('button', { name: '更多文件管理器操作' }).click()

    const menu = orcaPage.getByRole('menu')
    const groupedName = menu.getByRole('menuitemradio', { name: '名称（文件夹优先）' })
    const mixedName = menu.getByRole('menuitemradio', { name: '名称（文件和文件夹混排）' })
    await expect(groupedName).toHaveAttribute('aria-checked', 'true')
    await expect(mixedName).toBeVisible()
    await expect(menu.getByRole('menuitemradio', { name: '修改时间' })).toBeVisible()
    await expect(menu.getByRole('menuitemradio', { name: '创建时间' })).toBeVisible()
    // Name-ascending is the default, so the direction row reads "升序".
    await expect(menu.getByRole('menuitem', { name: '升序' })).toBeVisible()

    const worktreeId = await getActiveWorktreeId(orcaPage)
    const readSort = async () =>
      orcaPage.evaluate((id) => {
        const sort = window.__store?.getState().fileExplorerSortByWorktree?.[id]
        return sort ? `${sort.key}:${sort.direction}` : null
      }, worktreeId!)

    await mixedName.click()
    await expect.poll(readSort).toBe('name-mixed:asc')

    await orcaPage.getByRole('button', { name: '更多文件管理器操作' }).click()
    await expect(mixedName).toHaveAttribute('aria-checked', 'true')
    await menu.getByRole('menuitemradio', { name: '修改时间' }).click()
    await expect.poll(readSort).toBe('modified:desc')
  })
})
