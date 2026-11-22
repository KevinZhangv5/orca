import { describe, expect, it } from 'vitest'
import type { GroupHeaderRow } from '../../../../../../shared/sidebar-list/row-types'
import { getWorktreeHostIdentity } from '../../../../../../shared/worktree/host-qualified-identity'
import { buildWorktreeOccurrencePlan } from '../../../../../../shared/sidebar-list/lineage/worktree-occurrence-plan'
import type { DetectedWorktreeListResult } from '../../../../../../shared/worktree/types'
import { makeRepo, makeWorktree } from '../../../worktree-jump/worktree-jump-palette-test-fixtures'
import { buildRenderableRows } from './renderable-rows'
import { getSingleWorktreeProjects } from './single-worktree-projects'

const repo = makeRepo()
const local = makeWorktree('main', 'main', { hostId: 'local' })
const remote = { ...local, hostId: 'runtime:A' } as const
const second = makeWorktree('feature', 'feature', { hostId: 'local', isPinned: true })
const header: GroupHeaderRow = {
  type: 'header',
  icon: { kind: 'project' },
  repo,
  hostId: 'local',
  key: 'repo:one',
  count: 1
}
const occurrencePlan = buildWorktreeOccurrencePlan({
  rows: [local, remote],
  childrenByParentIdentity: new Map(),
  identityOf: getWorktreeHostIdentity,
  isPinned: (row) => row.isPinned,
  duplicatePinned: false,
  sectionsOf: ({ natural }) => [{ key: header.key, items: natural }]
})

function project(
  options: {
    known?: (typeof local)[]
    scanned?: (typeof local)[]
    authoritative?: boolean
    row?: GroupHeaderRow
  } = {}
) {
  const list: DetectedWorktreeListResult = {
    repoId: repo.id,
    source: 'git',
    authoritative: options.authoritative ?? true,
    worktrees: (options.scanned ?? [local, remote]).map((worktree) => ({
      ...worktree,
      ownership: 'external',
      selectedCheckout: true,
      visible: true
    }))
  }
  const row = options.row ?? header
  const rows = [row]
  return buildRenderableRows(
    rows,
    getSingleWorktreeProjects({
      rows,
      worktrees: options.known ?? [local, remote],
      detectedByRepo: { [repo.id]: list },
      occurrencePlan
    })
  )[0]
}

describe('single Worktree project projection', () => {
  it('qualifies twin checkouts by host even when the project section is collapsed', () => {
    expect(project()).toMatchObject({ singleWorktree: { worktree: local } })
    expect(project({ row: { ...header, hostId: 'runtime:A' } })).toMatchObject({
      singleWorktree: { worktree: remote }
    })
  })

  it('keeps the section when the visible row is the only one after pinning or filtering', () => {
    expect(project({ known: [local, second] })).toBe(header)
    expect(project({ scanned: [local, { ...second, isArchived: true }] })).toBe(header)
  })

  it('keeps unverified Git sections expandable and supports authoritative folder projects', () => {
    expect(project({ authoritative: false })).toBe(header)
    expect(project({ row: { ...header, count: 0 } })).not.toHaveProperty('singleWorktree')
    expect(
      project({ authoritative: false, row: { ...header, repo: { ...repo, kind: 'folder' } } })
    ).toMatchObject({ singleWorktree: { worktree: local } })
  })
})
