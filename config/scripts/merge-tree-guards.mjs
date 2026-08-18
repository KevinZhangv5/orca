/**
 * Two checks merge-upstream.mjs runs that Git itself cannot: whether the branch's
 * previous upstream tag is even on the target's line, and whether the tree Git
 * produced still parses. Both cover ground the conflict list never reaches.
 */
import { spawnSync } from 'node:child_process'

export function refShortName(ref) {
  return ref.replace(/^refs\/(remotes|tags|heads)\//, '')
}

/** Upstream release tags are cut from different points on main, so the tag this
 *  branch already carries is often NOT an ancestor of the next one. Everything it
 *  holds that the target lacks then looks like a local change to the merge —
 *  exactly the judgement a resolver gets wrong without being told.
 *  `runGit(args)` must return a spawnSync-shaped result. Null means no comparable
 *  tag (a fresh clone, or the target IS the tag we already have). */
export function describeMergeLineage(targetRef, { runGit }) {
  const described = runGit(['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*', 'HEAD'])
  if (described.status !== 0) {
    return null
  }
  const previousTag = (described.stdout ?? '').trim()
  if (!previousTag || previousTag === refShortName(targetRef)) {
    return null
  }
  if (runGit(['merge-base', '--is-ancestor', previousTag, targetRef]).status === 0) {
    return { previousTag, isAncestor: true, aheadCount: 0, aheadSamples: [] }
  }
  const range = `${targetRef}..${previousTag}`
  return {
    previousTag,
    isAncestor: false,
    aheadCount: Number((runGit(['rev-list', '--count', range]).stdout ?? '0').trim()) || 0,
    aheadSamples: (runGit(['log', '--oneline', '--max-count=5', range]).stdout ?? '')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
  }
}

/** Says the part a resolver can't infer from the diff: what "we have it, they
 *  don't" actually means for this pair of refs. No-ops when they are linear. */
export function reportLineage(lineage, targetLabel, log) {
  if (!lineage || lineage.isAncestor !== false) {
    return
  }
  log(
    `注意：上一个已合入的上游 tag ${lineage.previousTag} 不是 ${targetLabel} 的祖先，` +
      `本分支带有 ${lineage.aheadCount} 个目标线上没有的上游提交。`
  )
  log('冲突里「本地有、上游没有」的内容未必是本 fork 的改动，默认保留并检查引用完整性。')
}

/** Catches what a resolver never looks at: Git's own auto-merge of the
 *  NON-conflicting hunks. Two release lines editing adjacent lines of one file
 *  merge cleanly into a duplicate declaration — a syntax error nobody sees until
 *  something imports that file. oxlint reports those as errors in seconds.
 *  Deliberately not `pnpm run lint`: that chains seven more gates whose
 *  pre-existing warnings would keep this permanently red.
 *  Returns the failure text, or null when the tree is fine (or oxlint won't run). */
export function runMergedTreeLint(repoRoot, { onSkip } = {}) {
  const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
  const result = spawnSync(pnpm, ['exec', 'oxlint'], { cwd: repoRoot, encoding: 'utf8' })
  if (result.error) {
    onSkip?.(result.error.message)
    return null
  }
  if ((result.status ?? 1) === 0) {
    return null
  }
  return `${result.stdout ?? ''}${result.stderr ?? ''}`.trim() || 'oxlint 失败但没有输出'
}
