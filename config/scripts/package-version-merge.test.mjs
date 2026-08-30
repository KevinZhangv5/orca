import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { extractVersion, main, neutralizeVersion } from './package-version-merge.mjs'

describe('extractVersion / neutralizeVersion', () => {
  it('reads the version value off a standard package.json line', () => {
    expect(extractVersion('{\n  "name": "orca",\n  "version": "1.4.190",\n}\n')).toBe('1.4.190')
  })

  it('returns null when there is no version line', () => {
    expect(extractVersion('{\n  "name": "orca"\n}\n')).toBeNull()
  })

  it('swaps only the version value, keeping indentation and trailing comma', () => {
    const text = '{\n  "name": "orca",\n  "version": "1.4.188",\n  "private": true\n}\n'
    expect(neutralizeVersion(text)).toBe(
      '{\n  "name": "orca",\n  "version": "0.0.0-orca-merge-version-placeholder",\n  "private": true\n}\n'
    )
  })
})

describe('main', () => {
  let dir

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'orca-pkg-version-test-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  const write = (name, obj) => {
    const path = join(dir, name)
    writeFileSync(path, `${JSON.stringify(obj, null, 2)}\n`)
    return path
  }

  it('takes theirs version when only version diverges, leaving other fields untouched', () => {
    const basePath = write('base.json', { name: 'orca', version: '1.4.188', private: true })
    const oursPath = write('ours.json', { name: 'orca', version: '1.4.188', private: true })
    const theirsPath = write('theirs.json', { name: 'orca', version: '1.4.190', private: true })

    const status = main([basePath, oursPath, theirsPath])

    expect(status).toBe(0)
    expect(JSON.parse(readFileSync(oursPath, 'utf8'))).toEqual({
      name: 'orca',
      version: '1.4.190',
      private: true
    })
  })

  it('takes theirs version even when both sides independently changed it', () => {
    // Mirrors the real scenario: the merge base is further back than either parent, so
    // both "sides" show a changed version line even though this fork never edits it.
    const basePath = write('base.json', { name: 'orca', version: '1.4.180', private: true })
    const oursPath = write('ours.json', { name: 'orca', version: '1.4.188', private: true })
    const theirsPath = write('theirs.json', { name: 'orca', version: '1.4.190', private: true })

    const status = main([basePath, oursPath, theirsPath])

    expect(status).toBe(0)
    expect(JSON.parse(readFileSync(oursPath, 'utf8')).version).toBe('1.4.190')
  })

  it('does not swallow a real conflict elsewhere in the file', () => {
    const basePath = write('base.json', { name: 'orca', version: '1.4.188', dep: '1.0.0' })
    const oursPath = write('ours.json', { name: 'orca', version: '1.4.188', dep: '1.1.0' })
    const theirsPath = write('theirs.json', { name: 'orca', version: '1.4.190', dep: '1.2.0' })

    const status = main([basePath, oursPath, theirsPath])

    expect(status).not.toBe(0)
    const result = readFileSync(oursPath, 'utf8')
    expect(result).toContain('<<<<<<<')
    expect(result).toContain('>>>>>>>')
    // The failed path must not leave placeholder text behind for a human to puzzle over.
    expect(result).not.toContain('orca-merge-version-placeholder')
  })

  it('falls back to a real merge when no side has a version line', () => {
    const basePath = write('base.json', { name: 'orca', a: 1, mid: 'x', b: 2 })
    const oursPath = write('ours.json', { name: 'orca', a: 11, mid: 'x', b: 2 })
    const theirsPath = write('theirs.json', { name: 'orca', a: 1, mid: 'x', b: 22 })

    const status = main([basePath, oursPath, theirsPath])

    // Edits separated by an unchanged line merge cleanly, no placeholder trick needed.
    expect(status).toBe(0)
    expect(JSON.parse(readFileSync(oursPath, 'utf8'))).toEqual({
      name: 'orca',
      a: 11,
      mid: 'x',
      b: 22
    })
  })
})
