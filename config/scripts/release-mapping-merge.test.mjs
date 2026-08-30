import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { compareAppVersion, main, mergeReleaseMapping } from './release-mapping-merge.mjs'

const doc = (releases) => JSON.stringify({ schemaVersion: 1, releases })

describe('compareAppVersion', () => {
  it('compares numeric segments, not lexicographic strings', () => {
    // "1.4.9" < "1.4.10" numerically; a string sort would get this backwards.
    const versions = ['1.4.10', '1.4.9', '1.4.2'].map((appVersion) => ({ appVersion }))
    expect(versions.sort(compareAppVersion).map((v) => v.appVersion)).toEqual([
      '1.4.2',
      '1.4.9',
      '1.4.10'
    ])
  })

  it('ranks a bare release after its own pre-releases', () => {
    const versions = ['1.4.151', '1.4.151-rc.2', '1.4.151-rc.1'].map((appVersion) => ({
      appVersion
    }))
    expect(versions.sort(compareAppVersion).map((v) => v.appVersion)).toEqual([
      '1.4.151-rc.1',
      '1.4.151-rc.2',
      '1.4.151'
    ])
  })
})

describe('mergeReleaseMapping', () => {
  const base = [
    { appVersion: '1.4.186', skills: { 'orca-cli': 36 } },
    { appVersion: '1.4.188', skills: { 'orca-cli': 37 } }
  ]

  it('unions a new appVersion appended by each side, sorted ascending among themselves', () => {
    const ours = [...base, { appVersion: '1.4.190', skills: { 'orca-cli': 38 } }]
    const theirs = [...base, { appVersion: '1.4.189', skills: { 'orca-cli': 37 } }]

    const merged = JSON.parse(mergeReleaseMapping(doc(base), doc(ours), doc(theirs)))

    expect(merged.releases.map((r) => r.appVersion)).toEqual([
      '1.4.186',
      '1.4.188',
      '1.4.189',
      '1.4.190'
    ])
  })

  it('dedupes an identical appVersion appended on both sides', () => {
    const shared = { appVersion: '1.4.190', skills: { 'orca-cli': 38 } }
    const ours = [...base, shared]
    const theirs = [...base, shared]

    const merged = JSON.parse(mergeReleaseMapping(doc(base), doc(ours), doc(theirs)))

    expect(merged.releases).toHaveLength(3)
    expect(merged.releases.at(-1)).toEqual(shared)
  })

  it('refuses to guess when both sides add the same appVersion with different content', () => {
    const ours = [...base, { appVersion: '1.4.190', skills: { 'orca-cli': 38 } }]
    const theirs = [...base, { appVersion: '1.4.190', skills: { 'orca-cli': 39 } }]

    expect(mergeReleaseMapping(doc(base), doc(ours), doc(theirs))).toBeNull()
  })

  it('refuses to guess when a side edits an existing entry instead of only appending', () => {
    const ours = [
      { appVersion: '1.4.186', skills: { 'orca-cli': 36 } },
      { appVersion: '1.4.188', skills: { 'orca-cli': 99 } } // edited, not appended
    ]
    const theirs = [...base, { appVersion: '1.4.190', skills: { 'orca-cli': 38 } }]

    expect(mergeReleaseMapping(doc(base), doc(ours), doc(theirs))).toBeNull()
  })

  it('never reorders base entries, even when base itself is not in version order', () => {
    // Shape drawn from the real file: rc.1 -> final -> rc.2 out of numeric order.
    const unsortedBase = [
      { appVersion: '1.4.151-rc.1', skills: { 'orca-cli': 35 } },
      { appVersion: '1.4.151', skills: { 'orca-cli': 35 } },
      { appVersion: '1.4.151-rc.2', skills: { 'orca-cli': 35 } }
    ]
    const ours = [...unsortedBase, { appVersion: '1.4.190', skills: { 'orca-cli': 38 } }]
    const theirs = [...unsortedBase, { appVersion: '1.4.189', skills: { 'orca-cli': 37 } }]

    const merged = JSON.parse(mergeReleaseMapping(doc(unsortedBase), doc(ours), doc(theirs)))

    expect(merged.releases.map((r) => r.appVersion)).toEqual([
      '1.4.151-rc.1',
      '1.4.151',
      '1.4.151-rc.2',
      '1.4.189',
      '1.4.190'
    ])
  })
})

describe('main', () => {
  let dir

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'orca-release-mapping-test-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  const write = (name, releases) => {
    const path = join(dir, name)
    writeFileSync(path, `${doc(releases)}\n`)
    return path
  }

  const base = [{ appVersion: '1.4.188', skills: { 'orca-cli': 37 } }]

  it('writes the unioned, sorted result and exits 0', () => {
    const basePath = write('base.json', base)
    const oursPath = write('ours.json', [
      ...base,
      { appVersion: '1.4.190', skills: { 'orca-cli': 38 } }
    ])
    const theirsPath = write('theirs.json', [
      ...base,
      { appVersion: '1.4.189', skills: { 'orca-cli': 37 } }
    ])

    const status = main([basePath, oursPath, theirsPath])

    expect(status).toBe(0)
    const merged = JSON.parse(readFileSync(oursPath, 'utf8'))
    expect(merged.releases.map((r) => r.appVersion)).toEqual(['1.4.188', '1.4.189', '1.4.190'])
  })

  it('falls back to real conflict markers when the union rule cannot resolve it', () => {
    const basePath = write('base.json', base)
    const oursPath = write('ours.json', [
      ...base,
      { appVersion: '1.4.190', skills: { 'orca-cli': 38 } }
    ])
    const theirsPath = write('theirs.json', [
      ...base,
      { appVersion: '1.4.190', skills: { 'orca-cli': 39 } }
    ])

    const status = main([basePath, oursPath, theirsPath])

    expect(status).not.toBe(0)
    const result = readFileSync(oursPath, 'utf8')
    expect(result).toContain('<<<<<<<')
    expect(result).toContain('>>>>>>>')
  })
})
