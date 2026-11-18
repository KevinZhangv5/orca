import { describe, expect, it } from 'vitest'
import {
  DEFAULT_FILE_EXPLORER_SORT,
  compareFileExplorerEntries,
  defaultDirectionForSortKey,
  isFileExplorerSortDirection,
  isFileExplorerSortKey,
  sortFileExplorerEntries,
  type FileExplorerSort,
  type FileExplorerSortableEntry
} from './file-explorer-sort'

function entry(
  name: string,
  overrides: Partial<FileExplorerSortableEntry> = {}
): FileExplorerSortableEntry {
  return { name, isDirectory: false, ...overrides }
}

const sortBy = (key: FileExplorerSort['key'], direction: FileExplorerSort['direction']) => ({
  key,
  direction
})

describe('file explorer sort', () => {
  it('defaults to name ascending', () => {
    expect(DEFAULT_FILE_EXPLORER_SORT).toEqual({ key: 'name', direction: 'asc' })
  })

  it('reads time newest-first and name A→Z when the key changes', () => {
    expect(defaultDirectionForSortKey('name')).toBe('asc')
    expect(defaultDirectionForSortKey('name-mixed')).toBe('asc')
    expect(defaultDirectionForSortKey('modified')).toBe('desc')
    expect(defaultDirectionForSortKey('created')).toBe('desc')
  })

  it('keeps directories ahead of files in the grouped name and date modes', () => {
    const entries = [
      entry('zzz-dir', { isDirectory: true, mtimeMs: 1 }),
      entry('aaa-file', { mtimeMs: 999 })
    ]
    for (const sort of [
      sortBy('name', 'asc'),
      sortBy('name', 'desc'),
      sortBy('modified', 'asc'),
      sortBy('modified', 'desc'),
      sortBy('created', 'desc')
    ] as const) {
      expect(sortFileExplorerEntries(entries, sort).map((e) => e.name)[0]).toBe('zzz-dir')
    }
  })

  it('sorts files and directories together by natural name in both directions', () => {
    const entries = [
      entry('item20', { isDirectory: true }),
      entry('item2'),
      entry('item3', { isDirectory: true }),
      entry('item10')
    ]

    expect(
      sortFileExplorerEntries(entries, sortBy('name-mixed', 'asc')).map((e) => e.name)
    ).toEqual(['item2', 'item3', 'item10', 'item20'])
    expect(
      sortFileExplorerEntries(entries, sortBy('name-mixed', 'desc')).map((e) => e.name)
    ).toEqual(['item20', 'item10', 'item3', 'item2'])
  })

  it('orders names naturally in both directions', () => {
    const entries = [entry('item100'), entry('item9'), entry('item10')]

    expect(sortFileExplorerEntries(entries, sortBy('name', 'asc')).map((e) => e.name)).toEqual([
      'item9',
      'item10',
      'item100'
    ])
    expect(sortFileExplorerEntries(entries, sortBy('name', 'desc')).map((e) => e.name)).toEqual([
      'item100',
      'item10',
      'item9'
    ])
  })

  it('orders by modified time, newest first when descending', () => {
    const entries = [
      entry('old', { mtimeMs: 100 }),
      entry('new', { mtimeMs: 300 }),
      entry('mid', { mtimeMs: 200 })
    ]

    expect(sortFileExplorerEntries(entries, sortBy('modified', 'desc')).map((e) => e.name)).toEqual(
      ['new', 'mid', 'old']
    )
    expect(sortFileExplorerEntries(entries, sortBy('modified', 'asc')).map((e) => e.name)).toEqual([
      'old',
      'mid',
      'new'
    ])
  })

  it('sorts by birth time independently of modified time', () => {
    const entries = [
      entry('edited-later', { mtimeMs: 900, birthtimeMs: 100 }),
      entry('made-later', { mtimeMs: 200, birthtimeMs: 800 })
    ]

    expect(sortFileExplorerEntries(entries, sortBy('created', 'desc')).map((e) => e.name)).toEqual([
      'made-later',
      'edited-later'
    ])
    expect(sortFileExplorerEntries(entries, sortBy('modified', 'desc')).map((e) => e.name)).toEqual(
      ['edited-later', 'made-later']
    )
  })

  it('sinks entries missing the requested timestamp below the ones that have it', () => {
    const entries = [
      entry('no-birthtime', { mtimeMs: 500 }),
      entry('has-birthtime', { mtimeMs: 100, birthtimeMs: 100 })
    ]

    expect(sortFileExplorerEntries(entries, sortBy('created', 'desc')).map((e) => e.name)).toEqual([
      'has-birthtime',
      'no-birthtime'
    ])
    // Ascending too: "unknown" is not a small timestamp, it is the absence of one.
    expect(sortFileExplorerEntries(entries, sortBy('created', 'asc')).map((e) => e.name)).toEqual([
      'has-birthtime',
      'no-birthtime'
    ])
  })

  it('degrades a whole timestamp-less listing to name order — the older-remote-host case', () => {
    const entries = [entry('b'), entry('a'), entry('c')]

    expect(sortFileExplorerEntries(entries, sortBy('modified', 'desc')).map((e) => e.name)).toEqual(
      ['a', 'b', 'c']
    )
  })

  it('breaks equal timestamps by name so the order is a total order', () => {
    const entries = [
      entry('b', { mtimeMs: 100 }),
      entry('a', { mtimeMs: 100 }),
      entry('c', { mtimeMs: 100 })
    ]

    expect(sortFileExplorerEntries(entries, sortBy('modified', 'desc')).map((e) => e.name)).toEqual(
      ['a', 'b', 'c']
    )
  })

  it('ignores non-finite timestamps rather than ordering by NaN', () => {
    const entries = [entry('broken', { mtimeMs: Number.NaN }), entry('fine', { mtimeMs: 10 })]

    expect(sortFileExplorerEntries(entries, sortBy('modified', 'desc')).map((e) => e.name)).toEqual(
      ['fine', 'broken']
    )
  })

  it('never reports two entries as mutually smaller', () => {
    const a = entry('a', { mtimeMs: 100 })
    const b = entry('b', { mtimeMs: 200 })
    const sort = sortBy('modified', 'desc')

    expect(compareFileExplorerEntries(a, b, sort)).toBeGreaterThan(0)
    expect(compareFileExplorerEntries(b, a, sort)).toBeLessThan(0)
    expect(compareFileExplorerEntries(a, a, sort)).toBe(0)
  })

  it('rejects persisted values outside the known enums', () => {
    expect(isFileExplorerSortKey('modified')).toBe(true)
    expect(isFileExplorerSortKey('name-mixed')).toBe(true)
    expect(isFileExplorerSortKey('size')).toBe(false)
    expect(isFileExplorerSortKey(null)).toBe(false)
    expect(isFileExplorerSortDirection('desc')).toBe(true)
    expect(isFileExplorerSortDirection('DESC')).toBe(false)
  })
})
