/**
 * E2E for the File Explorer's selectable sort order.
 *
 * Covers the one thing unit tests mock away: that a listing crossing the real
 * renderer → preload → main → fs path actually arrives with timestamps. Without
 * them every time sort silently degrades to name order, and no unit test would
 * notice. Ordering itself is unit-tested in file-explorer-sort.test.ts.
 */

import { test, expect } from './helpers/orca-app'
import { waitForSessionReady, waitForActiveWorktree, getActiveWorktreeId } from './helpers/store'
import { openFileExplorer } from './helpers/file-explorer'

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
      async (root) =>
        (await window.api.fs.readDir({ dirPath: root })) as {
          name: string
          isDirectory: boolean
          mtimeMs?: number
          birthtimeMs?: number
        }[],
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

  test('the explorer overflow menu offers all three sort keys', async ({ orcaPage }) => {
    await waitForSessionReady(orcaPage)
    await waitForActiveWorktree(orcaPage)
    await openFileExplorer(orcaPage)

    // Labels come from the running locale, which this profile renders in Chinese.
    await orcaPage.getByRole('button', { name: '更多文件管理器操作' }).click()

    const menu = orcaPage.getByRole('menu')
    await expect(menu.getByRole('menuitemradio', { name: '名称' })).toBeVisible()
    await expect(menu.getByRole('menuitemradio', { name: '修改时间' })).toBeVisible()
    await expect(menu.getByRole('menuitemradio', { name: '创建时间' })).toBeVisible()
    // Name-ascending is the default, so the direction row reads "升序".
    await expect(menu.getByRole('menuitem', { name: '升序' })).toBeVisible()

    await menu.getByRole('menuitemradio', { name: '修改时间' }).click()

    const worktreeId = await getActiveWorktreeId(orcaPage)
    await expect
      .poll(async () =>
        orcaPage.evaluate((id) => {
          const sort = window.__store?.getState().fileExplorerSortByWorktree?.[id]
          return sort ? `${sort.key}:${sort.direction}` : null
        }, worktreeId!)
      )
      // Switching to a time key flips the direction to newest-first.
      .toBe('modified:desc')
  })
})
