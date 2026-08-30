import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  MERGE_DRIVERS,
  RERERE_SETTINGS,
  driverCommand,
  findRerereTrainer,
  missingDriverScripts
} from './setup-local-merge-env.mjs'

describe('driverCommand', () => {
  it('passes base/ours/theirs in the order git supplies them', () => {
    expect(driverCommand('config/scripts/package-version-merge.mjs')).toBe(
      'node config/scripts/package-version-merge.mjs %O %A %B'
    )
  })

  // An absolute path in .git/config breaks as soon as the clone moves, and a backslash
  // path breaks the driver under Git for Windows' shell.
  it('stays repo-relative with forward slashes', () => {
    for (const driver of MERGE_DRIVERS) {
      expect(driver.script.startsWith('/')).toBe(false)
      expect(driver.script).not.toContain('\\')
    }
  })
})

describe('MERGE_DRIVERS', () => {
  // A merge= name with no driver registered is not an error to git: it silently falls
  // back to the default driver, so a typo here loses the custom merge with no warning.
  it('registers exactly the names .gitattributes points at', () => {
    const attributes = readFileSync(new URL('../../.gitattributes', import.meta.url), 'utf8')
    const referenced = [...attributes.matchAll(/merge=(orca-\S+)/g)].map((m) => m[1])
    expect(new Set(referenced)).toEqual(new Set(MERGE_DRIVERS.map((d) => d.name)))
  })
})

describe('missingDriverScripts', () => {
  // A registered driver pointing at a missing script does not error: git reports CONFLICT
  // but leaves the file as ours with no markers, so theirs vanishes and it looks resolved.
  it('names every driver whose script is absent', () => {
    expect(missingDriverScripts('/repo', () => false).map((d) => d.name)).toEqual(
      MERGE_DRIVERS.map((d) => d.name)
    )
  })

  it('is empty when both scripts are there', () => {
    expect(missingDriverScripts('/repo', () => true)).toEqual([])
  })

  it('joins with the platform separator rather than assuming forward slashes', () => {
    const seen = []
    missingDriverScripts('/repo', (path) => {
      seen.push(path)
      return true
    })
    expect(seen).toEqual([
      join('/repo', 'config', 'scripts', 'package-version-merge.mjs'),
      join('/repo', 'config', 'scripts', 'release-mapping-merge.mjs')
    ])
  })
})

describe('RERERE_SETTINGS', () => {
  it('turns on recording and auto-staging of replayed resolutions', () => {
    expect(Object.fromEntries(RERERE_SETTINGS)).toEqual({
      'rerere.enabled': 'true',
      'rerere.autoupdate': 'true'
    })
  })
})

describe('findRerereTrainer', () => {
  const coreUsage = 'usage: git rerere [clear | forget <pathspec>... | diff | status]'

  it('prefers the contrib script when it is on PATH', () => {
    expect(findRerereTrainer({ rerereUsage: coreUsage, hasPathTrainer: true })).toEqual({
      kind: 'contrib'
    })
  })

  it('uses the built-in subcommand when git advertises it', () => {
    const usage = 'usage: git rerere [clear | forget | diff | status | train | gc]'
    expect(findRerereTrainer({ rerereUsage: usage, hasPathTrainer: false })).toEqual({
      kind: 'builtin'
    })
  })

  // git 2.52 ships no trainer at all; setup must degrade rather than fail.
  it('reports none when neither exists', () => {
    expect(findRerereTrainer({ rerereUsage: coreUsage, hasPathTrainer: false })).toBeNull()
  })
})
