import { describe, expect, it, vi } from 'vitest'
import {
  buildConflictBrief,
  parseUnmergedEntries,
  resolveMergeTarget
} from './merge-conflict-brief.mjs'
import { localBuildScript } from './merge-local-build.mjs'
import { runPostCommitSteps } from './merge-post-commit-order.mjs'
import { buildClaudeArgs, defaultBranchName, parseCliArgs } from './merge-upstream.mjs'

describe('parseCliArgs', () => {
  it('defaults to an unattended origin/main merge on opus', () => {
    const options = parseCliArgs([])
    expect(options).toMatchObject({
      target: undefined,
      remote: 'origin',
      model: 'opus',
      interactive: false,
      permissionMode: 'acceptEdits',
      maxRounds: 2,
      install: true
    })
    expect(options.fetch).toBe(true)
    expect(options.autoCommit).toBeUndefined()
  })

  it('reads the unattended knobs', () => {
    expect(parseCliArgs(['--max-rounds=4', '--timeout=5', '--no-install'])).toMatchObject({
      maxRounds: 4,
      timeoutMinutes: 5,
      install: false
    })
    expect(() => parseCliArgs(['--max-rounds=0'])).toThrow(/正数/)
    expect(() => parseCliArgs(['--timeout=abc'])).toThrow(/正数/)
  })

  // A tag target now merges its fork point on main; these two are the escape hatches.
  it('reads the fork-point escape hatches', () => {
    expect(parseCliArgs([])).toMatchObject({ tagExact: false, dryRun: false })
    expect(parseCliArgs(['v1.4.190', '--tag-exact', '--dry-run'])).toMatchObject({
      target: 'v1.4.190',
      tagExact: true,
      dryRun: true
    })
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

  it('lands on local/master after a build, and only after a build', () => {
    expect(parseCliArgs(['--branch', '--build'])).toMatchObject({
      build: true,
      land: true,
      landBranch: 'local/master'
    })
    expect(parseCliArgs(['--build', '--land=trunk'])).toMatchObject({ landBranch: 'trunk' })
    expect(parseCliArgs(['--build', '--no-land'])).toMatchObject({ build: true, land: false })
    // No --build means nothing was verified, so an explicit --land is a mistake worth reporting.
    expect(() => parseCliArgs(['--land'])).toThrow(/--build/)
    expect(() => parseCliArgs(['--build', '--land', '--no-land'])).toThrow(/不能同时用/)
  })
})

describe('buildClaudeArgs', () => {
  it('runs headless with a narrowed toolset and keeps the prompt last', () => {
    const args = buildClaudeArgs(parseCliArgs([]), '/repo/.git/brief.md')

    // Prompt first: the variadic tool flags eat every non-flag token that follows them.
    expect(args[0]).toContain('/repo/.git/brief.md')
    expect(args.slice(1, 6)).toEqual([
      '--model',
      'opus',
      '--permission-mode',
      'acceptEdits',
      '--print'
    ])
    const allowedAt = args.indexOf('--allowedTools')
    expect(args[allowedAt + 1]).toContain('Bash(git add:*)')
    expect(args[allowedAt + 2]).toBe('--disallowedTools')
    expect(args.at(-1)).toContain('Bash(git commit:*)')
  })

  it('drops the headless flags under --interactive', () => {
    const args = buildClaudeArgs(parseCliArgs(['--interactive', '--model=sonnet']), '/brief.md')

    expect(args).not.toContain('--print')
    expect(args).not.toContain('--allowedTools')
    expect(args).toEqual([args[0], '--model', 'sonnet', '--permission-mode', 'acceptEdits'])
  })
})

describe('runPostCommitSteps', () => {
  /** Records the call order so the assertions are about sequence, not just counts. */
  const stepsFor = ({ install = 0, backfill = 0 } = {}) => {
    const calls = []
    return {
      calls,
      log: vi.fn(),
      install: vi.fn(() => (calls.push('install'), install)),
      backfill: vi.fn(() => (calls.push('backfill'), backfill))
    }
  }

  it('installs before backfilling, so a version-only commit never triggers an install', () => {
    const steps = stepsFor()
    expect(runPostCommitSteps(null, steps)).toBe(0)
    expect(steps.calls).toEqual(['install', 'backfill'])
  })

  // The regression this module exists for: lint decides whether to build and land, not
  // whether the version identity gets written down. Returning 1 first froze the version.
  it('still backfills when the post-merge lint failed, and only then returns 1', () => {
    const steps = stepsFor()
    expect(runPostCommitSteps('config/x.mjs:2:9: error: duplicate declaration', steps)).toBe(1)
    expect(steps.backfill).toHaveBeenCalledTimes(1)
    expect(steps.log.mock.calls.flat().join()).toContain('不构建、不落地')
  })

  it('skips the install on a lint failure, which builds nothing anyway', () => {
    const steps = stepsFor()
    runPostCommitSteps('error', steps)
    expect(steps.calls).toEqual(['backfill'])
  })

  it('reports a failed install without going on to backfill', () => {
    const steps = stepsFor({ install: 1 })
    expect(runPostCommitSteps(null, steps)).toBe(1)
    expect(steps.backfill).not.toHaveBeenCalled()
  })

  it('reports a failed backfill in place of the lint verdict', () => {
    const steps = stepsFor({ backfill: 2 })
    expect(runPostCommitSteps('error', steps)).toBe(2)
    expect(steps.log).not.toHaveBeenCalled()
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
    expect(brief).not.toContain('无人值守')
  })

  it('tells an unattended run to finish on its own and flags a retry round', () => {
    const conflicts = [{ code: 'UU', path: 'src/a.ts', label: '双方都修改 (both modified)' }]
    const first = buildConflictBrief({ ...context, conflicts, unattended: true })
    expect(first).toContain('无人值守')
    expect(first).toContain('需人工复查')
    expect(first).not.toContain('第 2 轮')

    const retry = buildConflictBrief({ ...context, conflicts, unattended: true, round: 2 })
    expect(retry).toContain('第 2 轮')
  })

  it('adds the fork-specific rules only for the files that actually conflict', () => {
    const brief = buildConflictBrief({
      ...context,
      conflicts: [
        {
          code: 'UU',
          path: 'src/renderer/src/components/terminal-pane/input/keyboard/xterm-bypass-policy.ts',
          label: '双方都修改 (both modified)'
        },
        { code: 'UU', path: 'package.json', label: '双方都修改 (both modified)' }
      ]
    })
    expect(brief).toContain('macos-ime-punctuation.md')
    expect(brief).toContain('`version` 字段一律取上游')
    expect(brief).not.toContain('pnpm-lock.yaml')
  })

  const conflicts = [{ code: 'UU', path: 'src/a.ts', label: '双方都修改 (both modified)' }]

  it('stays quiet about lineage when the previous tag is an ancestor of the target', () => {
    const brief = buildConflictBrief({
      ...context,
      conflicts,
      lineage: { previousTag: 'v1.4.183', isAncestor: true, aheadCount: 0, aheadSamples: [] }
    })
    expect(brief).not.toContain('合并谱系')
  })

  it('warns that a non-ancestor previous tag makes "we have it, they do not" ambiguous', () => {
    const brief = buildConflictBrief({
      ...context,
      conflicts,
      lineage: {
        previousTag: 'v1.4.183',
        isAncestor: false,
        aheadCount: 29,
        aheadSamples: ['8d86b08e16 test: add golden E2E tests for source control workflows']
      }
    })
    expect(brief).toContain('合并谱系')
    expect(brief).toContain('v1.4.183')
    expect(brief).toContain('29 个')
    expect(brief).toContain('8d86b08e16')
    expect(brief).toContain('默认保留')
  })

  it('omits the lineage section entirely when lineage could not be resolved', () => {
    expect(buildConflictBrief({ ...context, conflicts, lineage: null })).not.toContain('合并谱系')
    expect(buildConflictBrief({ ...context, conflicts })).not.toContain('合并谱系')
  })

  it('hands the resolver the post-merge lint failure and says why it is off-conflict', () => {
    const brief = buildConflictBrief({
      ...context,
      conflicts: [],
      lintFailure: 'config/x.mjs:2:9: error: Identifier `step` has already been declared'
    })
    expect(brief).toContain('合并后自检失败')
    expect(brief).toContain('has already been declared')
    expect(brief).toContain('非冲突')
    // No conflicts this round, so the list header would be an empty section.
    expect(brief).not.toContain('## 冲突清单')
  })
})
