import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  appendReleaseMappingEntry,
  backfillVersionIdentity,
  parseMergeMessageTag,
  readTagIdentity,
  replacePackageVersion,
  runVersionIdentityBackfill,
  versionTagFor
} from './upstream-version-identity.mjs'

const ok = (stdout = '') => ({ status: 0, stdout })
const fail = { status: 1, stdout: '' }

const mapping = (...versions) =>
  `${JSON.stringify(
    {
      schemaVersion: 1,
      releases: versions.map((v) => ({ appVersion: v, skills: { 'orca-cli': 1 } }))
    },
    null,
    2
  )}\n`

/** A working tree with just the two files the backfill touches. */
function workTree(version, mappingText) {
  const root = mkdtempSync(join(tmpdir(), 'orca-identity-'))
  writeFileSync(join(root, 'package.json'), `{\n  "version": "${version}"\n}\n`)
  mkdirSync(join(root, 'resources', 'skills'), { recursive: true })
  writeFileSync(join(root, 'resources', 'skills', 'release-mapping.json'), mappingText)
  return root
}

const readMapping = (root) =>
  JSON.parse(readFileSync(join(root, 'resources', 'skills', 'release-mapping.json'), 'utf8'))

/** Fake `git show <tag>:<path>` for a tag whose package.json carries `version`. */
const tagGit = (version) => (args) =>
  args[0] === 'show'
    ? args[1].endsWith('package.json')
      ? ok(`{\n  "version": "${version}"\n}\n`)
      : ok(mapping('1.4.190', version))
    : ok()

describe('parseMergeMessageTag', () => {
  it('reads the tag out of a fork-point merge message', () => {
    expect(parseMergeMessageTag('Merge upstream v1.4.190 fork point e50cc309c3\n')).toBe('v1.4.190')
  })

  it("reads git's own tag merge message", () => {
    expect(parseMergeMessageTag("Merge tag 'v1.4.190' into merge/v1.4.190\n")).toBe('v1.4.190')
  })

  it('returns null rather than guessing on a branch merge', () => {
    expect(parseMergeMessageTag("Merge remote-tracking branch 'origin/main'\n")).toBeNull()
  })
})

describe('versionTagFor', () => {
  it('prefers the tag the caller already read off MERGE_MSG', () => {
    expect(versionTagFor({ kind: 'ref', versionTag: 'v1.4.190' })).toBe('v1.4.190')
  })

  it('uses branchLabel for a fork-point target and label for --tag-exact', () => {
    expect(versionTagFor({ forkPoint: true, branchLabel: 'v1.4.190', label: 'x' })).toBe('v1.4.190')
    expect(versionTagFor({ kind: 'tag', label: 'v1.4.190' })).toBe('v1.4.190')
  })

  it('gives up on a plain branch merge', () => {
    expect(versionTagFor({ kind: 'branch', label: 'origin/main' }, '/nope')).toBeNull()
  })
})

describe('replacePackageVersion', () => {
  const text = '{\n  "name": "orca",\n  "version": "1.4.190",\n  "type": "module"\n}\n'

  it('rewrites only the version line', () => {
    expect(replacePackageVersion(text, '1.4.191-rc.4')).toBe(
      '{\n  "name": "orca",\n  "version": "1.4.191-rc.4",\n  "type": "module"\n}\n'
    )
  })

  it('is a no-op when the version already matches', () => {
    expect(replacePackageVersion(text, '1.4.190')).toBe(text)
  })

  it('reports a package.json with no version field instead of inventing one', () => {
    expect(replacePackageVersion('{\n  "name": "orca"\n}\n', '1.4.190')).toBeNull()
  })
})

describe('appendReleaseMappingEntry', () => {
  const entry = { appVersion: '1.4.191-rc.4', skills: { 'orca-cli': 1 } }

  it('appends to the end, leaving the non-semver historical order intact', () => {
    const next = appendReleaseMappingEntry(mapping('1.0.81', '0.0.1', '1.4.190'), entry)
    expect(JSON.parse(next).releases.map((r) => r.appVersion)).toEqual([
      '1.0.81',
      '0.0.1',
      '1.4.190',
      '1.4.191-rc.4'
    ])
  })

  it('is a no-op when the row is already there', () => {
    const text = mapping('1.4.190', '1.4.191-rc.4')
    expect(appendReleaseMappingEntry(text, entry)).toBe(text)
  })

  // Consumers take the first matching appVersion, so a whole-file rewrite provoked by an
  // upstream formatting change would silently re-attribute a batch of old revisions.
  it('refuses to rewrite a file that does not round-trip', () => {
    const tabbed = JSON.stringify({ schemaVersion: 1, releases: [] }, null, '\t')
    expect(() => appendReleaseMappingEntry(tabbed, entry)).toThrow(/拒绝整表重写/)
  })

  it('rejects a file with no releases array', () => {
    expect(() => appendReleaseMappingEntry('{"schemaVersion":1}', entry)).toThrow(/releases/)
  })
})

describe('readTagIdentity', () => {
  it('picks the row matching the tag version, not the last one', () => {
    const identity = readTagIdentity('v1.4.191-rc.4', { runGit: tagGit('1.4.191-rc.4') })
    expect(identity.version).toBe('1.4.191-rc.4')
    expect(identity.entry).toMatchObject({ appVersion: '1.4.191-rc.4' })
  })

  it('uses forward slashes so git show works on Windows too', () => {
    const seen = []
    readTagIdentity('v1.4.191-rc.4', {
      runGit: (args) => {
        seen.push(args[1])
        return tagGit('1.4.191-rc.4')(args)
      }
    })
    expect(seen).toContain('v1.4.191-rc.4:resources/skills/release-mapping.json')
  })

  it('returns null when the tag has no readable version', () => {
    expect(readTagIdentity('v9.9.9', { runGit: () => fail })).toBeNull()
  })

  it('still reports the version when the tag has no matching mapping row', () => {
    const identity = readTagIdentity('v1.4.191-rc.4', {
      runGit: (args) =>
        args[1].endsWith('package.json') ? ok('{\n  "version": "1.4.191-rc.4"\n}\n') : fail
    })
    expect(identity).toEqual({ version: '1.4.191-rc.4', entry: null })
  })
})

describe('backfillVersionIdentity', () => {
  it('writes both files and reports what changed', () => {
    const root = workTree('1.4.190', mapping('1.4.190'))
    const result = backfillVersionIdentity(
      { repoRoot: root, tag: 'v1.4.191-rc.4' },
      { runGit: tagGit('1.4.191-rc.4') }
    )
    expect(result).toMatchObject({
      version: '1.4.191-rc.4',
      changed: ['package.json', 'resources/skills/release-mapping.json']
    })
    expect(readFileSync(join(root, 'package.json'), 'utf8')).toContain('"1.4.191-rc.4"')
    expect(readMapping(root).releases.map((r) => r.appVersion)).toEqual(['1.4.190', '1.4.191-rc.4'])
  })

  // The freeze this whole module exists for: merging a fork point leaves the version at
  // the PREVIOUS tag, so "did not go backwards" proves nothing — it must equal the tag.
  it('moves a frozen version forward to exactly the tag', () => {
    const root = workTree('1.4.190', mapping('1.4.190'))
    backfillVersionIdentity(
      { repoRoot: root, tag: 'v1.4.192-rc.0' },
      { runGit: tagGit('1.4.192-rc.0') }
    )
    expect(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version).toBe(
      '1.4.192-rc.0'
    )
  })

  it('reports nothing changed when the identity is already the tag', () => {
    const root = workTree('1.4.191-rc.4', mapping('1.4.190', '1.4.191-rc.4'))
    const result = backfillVersionIdentity(
      { repoRoot: root, tag: 'v1.4.191-rc.4' },
      { runGit: tagGit('1.4.191-rc.4') }
    )
    expect(result.changed).toEqual([])
  })
})

describe('runVersionIdentityBackfill', () => {
  it('skips without touching git when the target carries no tag', () => {
    const injected = { runGit: vi.fn(() => ok()), runGitInherit: vi.fn(), log: vi.fn() }
    expect(runVersionIdentityBackfill({ target: { kind: 'branch' } }, injected)).toBe(0)
    expect(injected.runGit).not.toHaveBeenCalled()
    expect(injected.log.mock.calls.flat().join()).toContain('不是 release tag')
  })

  const backfilling = (root, commit) => {
    const injected = {
      runGit: vi.fn(tagGit('1.4.191-rc.4')),
      runGitInherit: vi.fn(() => ok()),
      log: vi.fn()
    }
    const code = runVersionIdentityBackfill(
      { repoRoot: root, tag: 'v1.4.191-rc.4', commit },
      injected
    )
    return { code, ...injected }
  }

  it('commits the backfill on its own rather than amending the merge', () => {
    const run = backfilling(workTree('1.4.190', mapping('1.4.190')), true)
    expect(run.code).toBe(0)
    expect(run.runGit).toHaveBeenCalledWith([
      'add',
      '--',
      'package.json',
      'resources/skills/release-mapping.json'
    ])
    expect(run.runGitInherit).toHaveBeenCalledWith([
      'commit',
      '-m',
      'chore: 回填版本身份 v1.4.191-rc.4'
    ])
    expect(run.runGitInherit.mock.calls.flat(2)).not.toContain('--amend')
  })

  it('leaves the change in the tree and says so when not committing', () => {
    const run = backfilling(workTree('1.4.190', mapping('1.4.190')), false)
    expect(run.code).toBe(0)
    expect(run.runGitInherit).not.toHaveBeenCalled()
    expect(run.log.mock.calls.flat().join()).toContain('留在工作区')
  })

  it('does not commit when there was nothing to backfill', () => {
    const run = backfilling(workTree('1.4.191-rc.4', mapping('1.4.190', '1.4.191-rc.4')), true)
    expect(run.code).toBe(0)
    expect(run.runGitInherit).not.toHaveBeenCalled()
    expect(run.log.mock.calls.flat().join()).toContain('无需回填')
  })

  it('reports a failure exit code when the commit fails', () => {
    const injected = {
      runGit: vi.fn(tagGit('1.4.191-rc.4')),
      runGitInherit: vi.fn(() => fail),
      log: vi.fn()
    }
    const code = runVersionIdentityBackfill(
      { repoRoot: workTree('1.4.190', mapping('1.4.190')), tag: 'v1.4.191-rc.4', commit: true },
      injected
    )
    expect(code).toBe(1)
  })
})
