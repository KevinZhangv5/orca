import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readDirEntryTimestamps, toTimestampedDirEntry } from './dir-entry-timestamps'

const roots: string[] = []

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'orca-dir-entry-'))
  roots.push(root)
  return root
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('readDirEntryTimestamps', () => {
  it('reports the modification time it was given', async () => {
    const root = await makeRoot()
    const file = join(root, 'a.txt')
    await writeFile(file, 'x', 'utf8')
    const when = new Date('2020-06-01T00:00:00Z')
    await utimes(file, when, when)

    const stamps = await readDirEntryTimestamps(file)

    expect(stamps.mtimeMs).toBe(when.getTime())
  })

  it('returns an empty record instead of throwing on a missing path', async () => {
    const root = await makeRoot()

    await expect(readDirEntryTimestamps(join(root, 'gone.txt'))).resolves.toEqual({})
  })

  it('omits birthtime rather than reporting the epoch', async () => {
    const root = await makeRoot()
    const file = join(root, 'b.txt')
    await writeFile(file, 'x', 'utf8')

    const { birthtimeMs } = await readDirEntryTimestamps(file)

    // Platforms without a real birth time report 0; those must read as absent so
    // the sort sinks them instead of ordering them as 1970.
    expect(birthtimeMs === undefined || birthtimeMs > 0).toBe(true)
  })
})

describe('toTimestampedDirEntry', () => {
  it('carries the classification alongside the timestamps', async () => {
    const root = await makeRoot()
    await mkdir(join(root, 'sub'))
    await writeFile(join(root, 'file.txt'), 'x', 'utf8')
    const entries = await readdir(root, { withFileTypes: true })

    const mapped = await Promise.all(
      entries.map((entry) => toTimestampedDirEntry(root, entry, async (e) => e.isDirectory()))
    )
    const byName = new Map(mapped.map((entry) => [entry.name, entry]))

    expect(byName.get('sub')?.isDirectory).toBe(true)
    expect(byName.get('file.txt')?.isDirectory).toBe(false)
    expect(byName.get('file.txt')?.mtimeMs).toBeGreaterThan(0)
    expect(byName.get('file.txt')?.isSymlink).toBe(false)
  })

  it('still returns an entry when the target cannot be stat-ed', async () => {
    const root = await makeRoot()
    await writeFile(join(root, 'vanishing.txt'), 'x', 'utf8')
    const [entry] = await readdir(root, { withFileTypes: true })
    await rm(join(root, 'vanishing.txt'))

    const mapped = await toTimestampedDirEntry(root, entry, async () => false)

    expect(mapped).toMatchObject({ name: 'vanishing.txt', isDirectory: false })
    expect(mapped.mtimeMs).toBeUndefined()
  })
})
