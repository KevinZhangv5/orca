/**
 * Turns an upstream release tag into the commit it was cut from on main.
 *
 * Why this exists at all: upstream cuts every release branch from a different point
 * on main, so consecutive tags are not ancestors of each other. Merging a tag drags
 * the merge base BACKWARDS, and everything the previous tag merge brought in reappears
 * as a "local" change — 7649 upstream-side files for v1.4.190 versus 730 for its fork
 * point. The fork points themselves are strictly increasing (verified across 14
 * consecutive tags, zero regressions), and a release branch is essentially a
 * cherry-pick set of main, so merging the fork point loses no real fix.
 *
 * A hotfix that genuinely only exists on the release branch can be cherry-picked on
 * top afterwards: a cherry-pick adds no second parent, so the merge base stays linear.
 * Deliberately not automated here.
 *
 * Lives in its own file because it is fork-only logic upstream will never have — kept
 * out of merge-upstream.mjs so upstream edits to that script cannot conflict with it.
 * Target resolution came along for the same reason: this fork resolves a different
 * commit than the one the user named.
 */
import { resolveMergeTarget } from './merge-conflict-brief.mjs'
import { describeMergeLineage, reportLineage } from './merge-tree-guards.mjs'

/** Injected `runGit(args)` / `runGitInherit(args)` must return spawnSync-shaped results. */

/**
 * The fork point is read off `<remote>/main`, so a remote-tracking ref that the usual
 * `fetch --tags --prune` did not create (narrow refspec) has to be filled in first.
 * Respects an explicit --no-fetch: without the ref, resolution just falls back.
 */
export function ensureMainRef({ remote = 'origin', fetch = true, runGit, runGitInherit, log }) {
  const mainRef = `refs/remotes/${remote}/main`
  if (runGit(['rev-parse', '--verify', '--quiet', `${mainRef}^{commit}`]).status === 0) {
    return true
  }
  if (!fetch) {
    return false
  }
  log?.(`git fetch ${remote} main（分叉点需要最新的 ${remote}/main）`)
  runGitInherit(['fetch', remote, 'main'])
  return runGit(['rev-parse', '--verify', '--quiet', `${mainRef}^{commit}`]).status === 0
}

/**
 * Returns the target to merge. Non-tag targets, and any case where no fork point
 * applies, come back unchanged with a `fallbackReason` explaining why the tag itself
 * is being merged.
 */
export function resolveForkPoint(target, { remote = 'origin', runGit }) {
  if (target.kind !== 'tag') {
    return { ...target, forkPoint: false }
  }
  const mainRef = `refs/remotes/${remote}/main`
  if (runGit(['rev-parse', '--verify', '--quiet', `${mainRef}^{commit}`]).status !== 0) {
    return { ...target, forkPoint: false, fallbackReason: `本地没有 ${remote}/main` }
  }
  const base = runGit(['merge-base', target.ref, mainRef])
  const forkCommit = (base.stdout ?? '').trim()
  if (base.status !== 0 || !forkCommit) {
    return {
      ...target,
      forkPoint: false,
      fallbackReason: `算不出 ${target.label} 与 ${remote}/main 的分叉点（两者可能没有共同祖先）`
    }
  }
  const tagCommit = (runGit(['rev-parse', `${target.ref}^{commit}`]).stdout ?? '').trim()
  if (tagCommit && tagCommit === forkCommit) {
    return {
      ...target,
      forkPoint: false,
      fallbackReason: `${target.label} 本身就在 ${remote}/main 上`
    }
  }
  return {
    ...target,
    ref: forkCommit,
    kind: 'fork-point',
    label: `${target.label} 在 ${remote}/main 的分叉点`,
    // Branch names and merge messages need the tag, not the sentence above.
    branchLabel: target.label,
    forkPoint: true
  }
}

/** A raw SHA merges as "Merge commit '<sha>'", which loses the only record of which
 *  release this fork point belongs to — no tag ever enters our history now. */
export function mergeCommandArgs(target, targetCommit) {
  return target.forkPoint
    ? ['merge', '-m', `Merge upstream ${target.branchLabel} fork point ${targetCommit}`, target.ref]
    : ['merge', '--no-edit', target.ref]
}

/**
 * Everything between "the user named a target" and "git merge can run": which commit
 * that target really means, whether it is already in, and what the resolver has to be
 * told about the lineage. Returns `mergeArgs` ready to hand to git.
 */
export function planUpstreamMerge(options, { runGit, runGitInherit, log }) {
  const remote = options.remote ?? 'origin'
  if (options.fetch) {
    log(`git fetch ${remote} --tags --prune`)
    if (runGitInherit(['fetch', remote, '--tags', '--prune']).status !== 0) {
      throw new Error('git fetch 失败')
    }
  }
  const requested = resolveMergeTarget(options.target, {
    remote,
    refExists: (ref) => runGit(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).status === 0
  })
  if (!options.tagExact) {
    ensureMainRef({ remote, fetch: options.fetch, runGit, runGitInherit, log })
  }
  const target = options.tagExact
    ? { ...requested, forkPoint: false }
    : resolveForkPoint(requested, { remote, runGit })
  target.branchLabel ??= target.label
  if (target.fallbackReason) {
    log(`直接合并 tag 本身：${target.fallbackReason}`)
  }
  const targetCommit = (runGit(['log', '-1', '--format=%h %s', target.ref]).stdout ?? '').trim()
  log(`合并目标：${target.label} → ${targetCommit}`)

  if (runGit(['merge-base', '--is-ancestor', target.ref, 'HEAD']).status === 0) {
    log(
      target.forkPoint
        ? `该分叉点已在本分支历史里：${target.branchLabel} 与上一版切自 main 的同一点，或它已经合过；两种情况都没有新增上游内容。`
        : '当前分支已包含该目标，无需合并。'
    )
    return { target, targetCommit, upToDate: true }
  }

  const range = `HEAD..${target.ref}`
  log(`待合入 ${(runGit(['rev-list', '--count', range]).stdout ?? '').trim()} 个提交，最近几个：`)
  console.log((runGit(['log', '--oneline', '--max-count=10', range]).stdout ?? '').trim())

  // Computed before the merge starts: afterwards HEAD carries the target and
  // `git describe` would answer about the merge result, not what we came in with.
  const lineage = describeMergeLineage(target.ref, { runGit })
  reportLineage(lineage, target.label, log)
  if (target.forkPoint && lineage?.isAncestor === false) {
    log(
      '上面这条只针对历史上直接合过的 tag：本次合的是分叉点，此后 merge base 只会前进，不会再回退。'
    )
  }
  return {
    target,
    targetCommit,
    upToDate: false,
    lineage,
    mergeArgs: mergeCommandArgs(target, targetCommit)
  }
}
