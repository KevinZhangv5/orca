import { describe, expect, it, vi } from 'vitest'
import {
  ensureMainRef,
  mergeCommandArgs,
  planUpstreamMerge,
  resolveForkPoint
} from './upstream-fork-point.mjs'

const ok = (stdout = '') => ({ status: 0, stdout })
const fail = { status: 1, stdout: '' }

/** Routes fake git calls by their first matching argument. */
function gitRouter(routes) {
  return (args) => {
    const key = Object.keys(routes).find((prefix) => args.join(' ').includes(prefix))
    return key === undefined ? fail : routes[key]
  }
}

const tag = { ref: 'refs/tags/v1.4.190', kind: 'tag', label: 'v1.4.190', spec: 'v1.4.190' }

describe('resolveForkPoint', () => {
  it('swaps the tag for its fork point on main', () => {
    const target = resolveForkPoint(tag, {
      runGit: gitRouter({
        'rev-parse --verify': ok(),
        'merge-base': ok('e50cc309c3\n'),
        'rev-parse refs/tags': ok('6e4f817101\n')
      })
    })
    expect(target).toMatchObject({
      ref: 'e50cc309c3',
      kind: 'fork-point',
      branchLabel: 'v1.4.190',
      forkPoint: true
    })
    expect(target.label).toContain('origin/main')
  })

  it('leaves a branch target alone', () => {
    const branch = { ref: 'refs/remotes/origin/main', kind: 'branch', label: 'origin/main' }
    expect(resolveForkPoint(branch, { runGit: () => ok() })).toMatchObject({
      ref: 'refs/remotes/origin/main',
      forkPoint: false
    })
  })

  it('falls back to the tag when the fork point cannot be computed', () => {
    const noMain = resolveForkPoint(tag, { runGit: () => fail })
    expect(noMain).toMatchObject({ ref: tag.ref, forkPoint: false })
    expect(noMain.fallbackReason).toContain('origin/main')

    const noBase = resolveForkPoint(tag, {
      runGit: gitRouter({ 'rev-parse --verify': ok(), 'merge-base': ok('  \n') })
    })
    expect(noBase.fallbackReason).toContain('分叉点')
  })

  // A tag cut straight off main: merging the fork point would merge the tag anyway.
  it('falls back when the tag itself sits on main', () => {
    const target = resolveForkPoint(tag, {
      runGit: gitRouter({
        'rev-parse --verify': ok(),
        'merge-base': ok('6e4f817101\n'),
        'rev-parse refs/tags': ok('6e4f817101\n')
      })
    })
    expect(target).toMatchObject({ ref: tag.ref, forkPoint: false })
    expect(target.fallbackReason).toContain('本身就在')
  })

  it('honours a non-default remote', () => {
    const seen = []
    resolveForkPoint(tag, {
      remote: 'fork',
      runGit: (args) => {
        seen.push(args.join(' '))
        return args[0] === 'merge-base' ? ok('abc1234') : ok()
      }
    })
    expect(seen).toContain('merge-base refs/tags/v1.4.190 refs/remotes/fork/main')
  })
})

describe('ensureMainRef', () => {
  it('does not fetch when the ref is already there', () => {
    const runGitInherit = vi.fn()
    expect(ensureMainRef({ runGit: () => ok(), runGitInherit })).toBe(true)
    expect(runGitInherit).not.toHaveBeenCalled()
  })

  it('fetches the missing branch, and respects --no-fetch', () => {
    const runGitInherit = vi.fn()
    const runGit = vi.fn().mockReturnValueOnce(fail).mockReturnValue(ok('e50cc309c3'))
    expect(ensureMainRef({ runGit, runGitInherit, log: () => {} })).toBe(true)
    expect(runGitInherit).toHaveBeenCalledWith(['fetch', 'origin', 'main'])

    expect(ensureMainRef({ fetch: false, runGit: () => fail, runGitInherit })).toBe(false)
    expect(runGitInherit).toHaveBeenCalledTimes(1)
  })
})

describe('mergeCommandArgs', () => {
  it('names the release in the merge message of a fork-point merge', () => {
    const args = mergeCommandArgs(
      { ref: 'e50cc309c3', forkPoint: true, branchLabel: 'v1.4.190' },
      'e50cc309c3 fix(runtime): …'
    )
    expect(args[0]).toBe('merge')
    expect(args[1]).toBe('-m')
    expect(args[2]).toContain('v1.4.190')
    expect(args.at(-1)).toBe('e50cc309c3')
  })

  it('keeps --no-edit for a plain ref merge', () => {
    expect(mergeCommandArgs({ ref: 'origin/main', forkPoint: false })).toEqual([
      'merge',
      '--no-edit',
      'origin/main'
    ])
  })
})

describe('planUpstreamMerge', () => {
  const deps = (routes) => ({
    runGit: gitRouter(routes),
    runGitInherit: vi.fn(),
    log: vi.fn()
  })

  const resolvable = {
    'rev-parse --verify --quiet refs/tags/v1.4.190': ok(),
    'rev-parse --verify --quiet refs/remotes/origin/main': ok(),
    'merge-base refs/tags': ok('e50cc309c3\n'),
    'rev-parse refs/tags/v1.4.190^{commit}': ok('6e4f817101\n'),
    'log -1': ok('e50cc309c3 fix(runtime): …\n'),
    'rev-list --count': ok('499\n'),
    'log --oneline': ok('e50cc309c3 fix(runtime): …\n')
  }

  it('plans a fork-point merge for a tag target', () => {
    const injected = deps(resolvable)
    const plan = planUpstreamMerge({ target: 'v1.4.190' }, injected)

    expect(plan.target).toMatchObject({ ref: 'e50cc309c3', forkPoint: true })
    expect(plan.upToDate).toBe(false)
    expect(plan.mergeArgs).toContain('-m')
    expect(injected.log.mock.calls.flat().join('\n')).toContain('待合入 499 个提交')
  })

  it('reports gap=0 as up to date instead of an error', () => {
    const injected = deps({ ...resolvable, 'merge-base --is-ancestor': ok() })
    const plan = planUpstreamMerge({ target: 'v1.4.190' }, injected)

    expect(plan.upToDate).toBe(true)
    expect(plan.mergeArgs).toBeUndefined()
    expect(injected.log.mock.calls.flat().join('\n')).toContain('没有新增上游内容')
  })

  it('refuses to plan against stale refs when the fetch fails', () => {
    const injected = { ...deps(resolvable), runGitInherit: () => ({ status: 1 }) }
    expect(() => planUpstreamMerge({ target: 'v1.4.190', fetch: true }, injected)).toThrow(
      /git fetch/
    )
  })

  it('merges the tag itself under --tag-exact, without touching origin/main', () => {
    const injected = deps(resolvable)
    const plan = planUpstreamMerge({ target: 'v1.4.190', tagExact: true }, injected)

    expect(plan.target).toMatchObject({ ref: 'refs/tags/v1.4.190', forkPoint: false })
    expect(plan.mergeArgs).toEqual(['merge', '--no-edit', 'refs/tags/v1.4.190'])
    expect(plan.target.branchLabel).toBe('v1.4.190')
    expect(injected.runGitInherit).not.toHaveBeenCalled()
  })
})
