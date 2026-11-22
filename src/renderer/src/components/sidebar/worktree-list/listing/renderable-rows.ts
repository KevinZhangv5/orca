import { PINNED_GROUP_KEY } from '../../../../../../shared/sidebar-list/sections/group-keys'
import type { HostSectionRow } from '../../../../../../shared/sidebar-list/hosts/host-section-rows'
import type { RenderRow } from './render-row'

export type WorktreeItemRow = Extract<HostSectionRow, { type: 'item' }>
export type FolderWorkspaceItemRow = Extract<HostSectionRow, { type: 'folder-workspace' }>

export function isWorktreeItemRow(row: HostSectionRow): row is WorktreeItemRow {
  return row.type === 'item'
}

export function isPinnedWorktreeRow(row: WorktreeItemRow): boolean {
  return row.sectionKey === PINNED_GROUP_KEY
}

// Collapse a parent and its visible lineage descendants into one virtual row so the card renders them inline.
export function buildRenderableRows(
  rows: HostSectionRow[],
  singleProjects?: ReadonlyMap<HostSectionRow, WorktreeItemRow>
): RenderRow[] {
  const foldedRowKeys = new Set(Array.from(singleProjects?.values() ?? [], (item) => item.rowKey))
  const renderRows: RenderRow[] = []
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index]
    if (row.type === 'header') {
      const singleWorktree = singleProjects?.get(row)
      renderRows.push(singleWorktree ? { ...row, singleWorktree } : row)
      continue
    }
    if (row.type === 'item' && foldedRowKeys.has(row.rowKey)) {
      continue
    }
    renderRows.push(row)
  }
  return renderRows
}
