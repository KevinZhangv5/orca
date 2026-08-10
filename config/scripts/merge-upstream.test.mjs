import { describe, expect, it } from 'vitest'
import {
  buildConflictBrief,
  parseUnmergedEntries,
  resolveMergeTarget
} from './merge-conflict-brief.mjs'
import { defaultBranchName, localBuildScript, parseCliArgs } from './merge-upstream.mjs'

describe('parseCliArgs', () => {
  it('defaults to origin/main with the opus resolver', () => {
    const options = parseCliArgs([])
    expect(options).toMatchObject({ target: undefined, remote: 'origin', model: 'opus' })
    expect(options.fetch).toBe(true)
    expect(options.autoCommit).toBeUndefined()
  })

  it('reads the target and the value options', () => {
    const options = parseCliArgs([
      'v1.4.177',
      '--remote=fork',
      '--model=sonnet',
      '--permission-mode=acceptEdits',
      '--no-fetch',
      '--no-commit'
    ])
    expect(options).toMatchObject({
      target: 'v1.4.177',
      remote: 'fork',
      model: 'sonnet',
      permissionMode: 'acceptEdits',
      fetch: false,
      autoCommit: false
    })
  })

  it('rejects unknown flags and a second target', () => {
    expect(() => parseCliArgs(['--rebase'])).toThrow(/未知选项/)
    expect(() => parseCliArgs(['main', 'v1.2.3'])).toThrow(/只能指定一个/)
  })

  it('takes --branch with or without a name, and --build', () => {
    expect(parseCliArgs(['--branch'])).toMatchObject({ createBranch: true, branch: undefined })
    expect(parseCliArgs(['--branch=merge/x', '--build'])).toMatchObject({
      createBranch: true,
      branch: 'merge/x',
      build: true
    })
  })
})

describe('defaultBranchName', () => {
  it('drops the remote prefix so the branch does not nest under it', () => {
    expect(defaultBranchName('origin/main')).toBe('merge/main')
    expect(defaultBranchName('v1.4.178')).toBe('merge/v1.4.178')
  })
})

describe('localBuildScript', () => {
  it('picks the arm64-only script on Apple silicon', () => {
    expect(localBuildScript('darwin', 'arm64')).toBe('build:mac:arm64')
    expect(localBuildScript('darwin', 'x64')).toBe('build:mac')
    expect(localBuildScript('win32', 'x64')).toBe('build:win')
    expect(localBuildScript('linux', 'x64')).toBe('build:linux')
    expect(() => localBuildScript('aix', 'ppc64')).toThrow(/本机构建脚本/)
  })
})

describe('resolveMergeTarget', () => {
  const resolverFor = (existing) => ({
    remote: 'origin',
    refExists: (ref) => existing.includes(ref)
  })

  it('maps an empty target to the remote main branch', () => {
    const target = resolveMergeTarget(undefined, resolverFor(['refs/remotes/origin/main']))
    expect(target).toMatchObject({
      ref: 'refs/remotes/origin/main',
      kind: 'branch',
      label: 'origin/main'
    })
  })

  it('adds the v prefix for bare version numbers', () => {
    const target = resolveMergeTarget('1.4.177', resolverFor(['refs/tags/v1.4.177']))
    expect(target).toMatchObject({ ref: 'refs/tags/v1.4.177', kind: 'tag', label: 'v1.4.177' })
  })

  it('prefers a tag over a same-named remote branch', () => {
    const target = resolveMergeTarget(
      'release',
      resolverFor(['refs/tags/release', 'refs/remotes/origin/release'])
    )
    expect(target.ref).toBe('refs/tags/release')
  })

  it('falls back to any resolvable ref', () => {
    const target = resolveMergeTarget('abc1234', resolverFor(['abc1234']))
    expect(target).toMatchObject({ ref: 'abc1234', kind: 'ref' })
  })

  it('reports the candidates it tried when nothing resolves', () => {
    expect(() => resolveMergeTarget('nope', resolverFor([]))).toThrow(/refs\/tags\/nope/)
  })
})

describe('parseUnmergedEntries', () => {
  it('keeps only unmerged codes and labels them', () => {
    const entries = parseUnmergedEntries(
      ['UU src/a.ts', 'M  src/staged.ts', 'DU src/b.ts', '?? src/new.ts', ''].join('\0')
    )
    expect(entries.map((entry) => entry.path)).toEqual(['src/a.ts', 'src/b.ts'])
    expect(entries[1].label).toContain('deleted by us')
  })

  it('skips the extra path field of rename entries', () => {
    const entries = parseUnmergedEntries(
      ['R  src/new.ts', 'src/old.ts', 'AA src/both.ts', ''].join('\0')
    )
    expect(entries.map((entry) => entry.path)).toEqual(['src/both.ts'])
  })
})

describe('buildConflictBrief', () => {
  const context = {
    repoRoot: '/repo',
    branch: 'local/master',
    target: { label: 'origin/main', kind: 'branch' },
    targetCommit: 'abc1234 upstream change'
  }

  it('lists every conflict and forbids committing', () => {
    const brief = buildConflictBrief({
      ...context,
      conflicts: [{ code: 'UU', path: 'src/a.ts', label: '双方都修改 (both modified)' }]
    })
    expect(brief).toContain('src/a.ts')
    expect(brief).toContain('不要** `git commit`')
    expect(brief).not.toContain('xterm-bypass-policy')
  })

  it('adds the fork-specific rules only for the files that actually conflict', () => {
    const brief = buildConflictBrief({
      ...context,
      conflicts: [
        {
          code: 'UU',
          path: 'src/renderer/src/components/terminal-pane/xterm-bypass-policy.ts',
          label: '双方都修改 (both modified)'
        },
        { code: 'UU', path: 'package.json', label: '双方都修改 (both modified)' }
      ]
    })
    expect(brief).toContain('macos-ime-punctuation.md')
    expect(brief).toContain('`version` 字段一律取上游')
    expect(brief).not.toContain('pnpm-lock.yaml')
  })
})
