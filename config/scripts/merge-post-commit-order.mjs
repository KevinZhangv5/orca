/**
 * The order of the three things that run once the merge commit exists: the dependency
 * install, the version-identity backfill, and the verdict of the post-merge lint.
 *
 * Its own module because that order is load-bearing and every way of getting it wrong
 * fails silently — nothing throws, the run just quietly produces the wrong thing.
 *
 *   - Backfill must run AFTER the install. `installIfDependenciesChanged` diffs the
 *     package.json PATH, not its dependency fields, so a version bump committed ahead of
 *     it looks exactly like a dependency change and drags in a full pnpm install for a
 *     one-line edit that touches no dependency.
 *
 *   - Backfill must run BEFORE the lint verdict returns. Lint decides whether to build
 *     and land; it does not decide whether this merge's version identity gets written
 *     down — the two are unrelated. Returning on the lint failure first (what this code
 *     used to do) leaves a merge that Git already committed whose package.json still
 *     names the PREVIOUS release, and no error anywhere says so.
 *
 * The install is skipped when lint already failed: that run builds nothing, so stale
 * node_modules costs nothing, and it is what the script did before the backfill moved.
 */
export function runPostCommitSteps(cleanMergeLint, { install, backfill, log }) {
  if (!cleanMergeLint) {
    const installed = install()
    if (installed !== 0) {
      return installed
    }
  }
  const backfilled = backfill()
  if (backfilled !== 0) {
    return backfilled
  }
  if (cleanMergeLint) {
    log('合并提交已经产生，请修掉后再提交一次；本次不构建、不落地。')
    return 1
  }
  return 0
}
