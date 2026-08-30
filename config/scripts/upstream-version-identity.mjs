/**
 * Backfills the version identity — package.json's `version` and this release's row in
 * release-mapping.json — from the upstream tag after a fork-point merge.
 *
 * Why it is needed even though nothing visibly breaks: upstream bumps the version only
 * on the release branch, never on main. origin/main has sat at 1.4.178-rc.2 across every
 * tag checked (v1.4.188, v1.4.190, v1.4.191-rc.4, v1.4.192-rc.0). So on the theirs side
 * the version is unchanged relative to the merge base and the three-way merge silently
 * keeps ours. The symptom is not a rollback, it is that the version FREEZES: merging
 * v1.4.191-rc.4's fork point leaves package.json at 1.4.190 and release-mapping.json
 * without its 1.4.191-rc.4 row, with no error anywhere.
 *
 * Why this is NOT redundant with the orca-package-version merge driver — the two defend
 * against opposite failures, and deleting either leaves a silent hole:
 *   - The driver only runs on a CONFLICT and picks theirs. Here theirs never differs
 *     from base, so the driver never fires at all.
 *   - The day upstream does bump the version on main, the driver taking theirs would
 *     actively move us BACKWARDS to whatever main carries. This backfill is what pulls
 *     it back to the tag.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** `git show <rev>:<path>` only accepts forward slashes; the fs path is built separately. */
const MAPPING_GIT_PATH = 'resources/skills/release-mapping.json'
const MAPPING_FS_SEGMENTS = ['resources', 'skills', 'release-mapping.json']

const serialize = (value) => `${JSON.stringify(value, null, 2)}\n`

/** The tag never enters our history now, so the merge message is the only place it
 *  survives a conflict pause. Handles our fork-point message and git's default alike. */
export function parseMergeMessageTag(message) {
  return (
    /^Merge upstream (\S+) fork point /m.exec(message)?.[1] ??
    /^Merge tag '([^']+)'/m.exec(message)?.[1] ??
    null
  )
}

export function readMergeMessageTag(gitDir) {
  try {
    return parseMergeMessageTag(readFileSync(join(gitDir, 'MERGE_MSG'), 'utf8'))
  } catch {
    return null
  }
}

/** A fork-point target carries the tag in branchLabel and --tag-exact in label; under
 *  --continue only MERGE_HEAD is known, so the tag is read off MERGE_MSG — by the caller
 *  while the merge is still open, or here as a last resort. */
export function versionTagFor(target, gitDir) {
  if (target?.versionTag) {
    return target.versionTag
  }
  if (target?.forkPoint) {
    return target.branchLabel ?? null
  }
  if (target?.kind === 'tag') {
    return target.label ?? null
  }
  return readMergeMessageTag(gitDir)
}

/** Text-level: nothing else in package.json may be reformatted on the way through. */
export function replacePackageVersion(text, version) {
  const pattern = /^(\s*"version"\s*:\s*")([^"]*)(")/m
  const match = pattern.exec(text)
  if (!match) {
    return null
  }
  return match[2] === version
    ? text
    : text.replace(pattern, (_, before, __, after) => `${before}${version}${after}`)
}

/**
 * Appends one release row. Entry order in this file is real append order, not semver —
 * consumers resolve with `??=` so the FIRST matching appVersion wins, and re-sorting
 * would silently re-attribute a batch of old revisions. Append only, never reorder.
 */
export function appendReleaseMappingEntry(text, entry) {
  const parsed = JSON.parse(text)
  if (!Array.isArray(parsed.releases)) {
    throw new Error('release-mapping.json 里没有 releases 数组')
  }
  if (parsed.releases.some((release) => release?.appVersion === entry.appVersion)) {
    return text
  }
  // Only re-serialize a file that already round-trips byte-for-byte, so an upstream
  // formatting change can never be laundered into a whole-file rewrite.
  if (serialize(parsed) !== text) {
    throw new Error('release-mapping.json 不是 2 空格 JSON，拒绝整表重写：请手工追加该条目。')
  }
  parsed.releases.push(entry)
  return serialize(parsed)
}

/** The tag's own version plus its release-mapping row, read straight out of the tag. */
export function readTagIdentity(tag, { runGit }) {
  const pkg = runGit(['show', `${tag}:package.json`])
  const version = pkg.status === 0 ? /"version"\s*:\s*"([^"]+)"/.exec(pkg.stdout ?? '')?.[1] : null
  if (!version) {
    return null
  }
  const mapping = runGit(['show', `${tag}:${MAPPING_GIT_PATH}`])
  let entry = null
  if (mapping.status === 0) {
    try {
      entry = JSON.parse(mapping.stdout).releases.find((r) => r?.appVersion === version) ?? null
    } catch {
      entry = null
    }
  }
  return { version, entry }
}

function rewrite(path, next) {
  const current = readFileSync(path, 'utf8')
  const updated = next(current)
  if (updated === null || updated === current) {
    return false
  }
  writeFileSync(path, updated, 'utf8')
  return true
}

/** Writes both files. Returns the repo-relative paths actually changed. */
export function backfillVersionIdentity({ repoRoot, tag }, { runGit }) {
  const identity = readTagIdentity(tag, { runGit })
  if (!identity) {
    return null
  }
  const changed = []
  if (
    rewrite(join(repoRoot, 'package.json'), (text) => replacePackageVersion(text, identity.version))
  ) {
    changed.push('package.json')
  }
  if (
    identity.entry &&
    rewrite(join(repoRoot, ...MAPPING_FS_SEGMENTS), (text) =>
      appendReleaseMappingEntry(text, identity.entry)
    )
  ) {
    changed.push(MAPPING_GIT_PATH)
  }
  return { version: identity.version, changed }
}

/**
 * The whole post-merge step: work out the tag, backfill, and either commit the result
 * on its own or hand it to the user. A separate commit rather than amending the merge:
 * that merge message is the only record of which release the fork point belongs to.
 * Leaving it uncommitted is not an option on the default path either — landMergeBranch
 * refuses to run with a dirty tree, so an unattended `--build --land` would fail last.
 */
export function runVersionIdentityBackfill(context, { runGit, runGitInherit, log }) {
  const tag = context.tag ?? versionTagFor(context.target, context.gitDir)
  if (!tag) {
    log('跳过版本身份回填：本次合并的目标不是 release tag。')
    return 0
  }
  const result = backfillVersionIdentity({ repoRoot: context.repoRoot, tag }, { runGit })
  if (!result) {
    log(`跳过版本身份回填：读不到 ${tag} 的 package.json 版本号。`)
    return 0
  }
  if (result.changed.length === 0) {
    log(`版本身份已是 ${tag}（${result.version}），无需回填。`)
    return 0
  }
  log(`已按 ${tag} 回填版本身份 ${result.version}：${result.changed.join('、')}`)
  if (!context.commit) {
    log('★ 这两处改动留在工作区，请 review 后自行 `git add` 并提交。')
    return 0
  }
  if (runGit(['add', '--', ...result.changed]).status !== 0) {
    log('回填内容 git add 失败，已留在工作区。')
    return 1
  }
  const committed = runGitInherit(['commit', '-m', `chore: 回填版本身份 ${tag}`])
  if (committed.status !== 0) {
    log('回填内容已暂存但提交失败，请手工 `git commit`。')
    return 1
  }
  return 0
}
