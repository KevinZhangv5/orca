#!/usr/bin/env node
/**
 * Git merge driver for resources/skills/release-mapping.json: both this fork and
 * upstream append a release entry, and the two appends always collide as a textual
 * insert-conflict. The fixed rule is a union of `releases` keyed by `appVersion`,
 * ordered ascending — order is load-bearing, see skill-bundle-artifacts.ts, which
 * assigns each skill revision the *first* appVersion it sees via `??=`.
 *
 * Only handles the documented append case. Anything else (an existing entry edited,
 * or the same appVersion added on both sides with different `skills`) is a real
 * conflict this driver can't resolve, so it defers to a plain textual 3-way merge.
 *
 * Registered via .gitattributes as `merge=orca-release-mapping`. Invoked by git as
 * `release-mapping-merge.mjs %O %A %B` (base, ours, theirs); must write the result to
 * %A and exit 0 on a clean merge, non-zero to leave the conflict for a human.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

function deepEqual(a, b) {
  if (a === b) {
    return true
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return false
  }
  const aKeys = Object.keys(a).sort()
  const bKeys = Object.keys(b).sort()
  if (aKeys.length !== bKeys.length || aKeys.some((key, index) => key !== bKeys[index])) {
    return false
  }
  return aKeys.every((key) => deepEqual(a[key], b[key]))
}

// Splits "1.4.147-rc.2.ghes" into a numeric [1,4,147] run plus a "-rc.2.ghes" tail so
// releases compare by number, not lexicographically (1.4.9 must sort before 1.4.10).
function versionKey(appVersion) {
  const match = /^(\d+(?:\.\d+)*)(.*)$/.exec(appVersion)
  return match
    ? { numeric: match[1].split('.').map(Number), suffix: match[2] }
    : { numeric: [0], suffix: appVersion }
}

export function compareAppVersion(a, b) {
  const ka = versionKey(a.appVersion)
  const kb = versionKey(b.appVersion)
  const length = Math.max(ka.numeric.length, kb.numeric.length)
  for (let index = 0; index < length; index += 1) {
    const diff = (ka.numeric[index] ?? 0) - (kb.numeric[index] ?? 0)
    if (diff !== 0) {
      return diff
    }
  }
  // Same numeric core: a bare release ("") outranks its own pre-releases ("-rc.0").
  if (ka.suffix === '' && kb.suffix !== '') {
    return 1
  }
  if (kb.suffix === '' && ka.suffix !== '') {
    return -1
  }
  return ka.suffix < kb.suffix ? -1 : ka.suffix > kb.suffix ? 1 : 0
}

// Returns the releases present in `releases` but absent from `baseMap`, or null if
// any entry that IS in `baseMap` was changed in place — that's outside the append-only
// rule this driver knows how to resolve.
function collectAdded(baseMap, releases) {
  const added = []
  for (const entry of releases) {
    const baseEntry = baseMap.get(entry.appVersion)
    if (baseEntry === undefined) {
      added.push(entry)
    } else if (!deepEqual(baseEntry, entry)) {
      return null
    }
  }
  return added
}

// Unions the two sides' newly appended entries, keyed by appVersion; the same
// appVersion added on both sides must carry identical content or this is a real
// conflict. Returns null on conflict, else the union sorted ascending.
function mergeAdded(oursAdded, theirsAdded) {
  const byVersion = new Map()
  for (const entry of oursAdded) {
    byVersion.set(entry.appVersion, entry)
  }
  for (const entry of theirsAdded) {
    const existing = byVersion.get(entry.appVersion)
    if (existing !== undefined && !deepEqual(existing, entry)) {
      return null
    }
    byVersion.set(entry.appVersion, entry)
  }
  return [...byVersion.values()].sort(compareAppVersion)
}

// Only the two sides' newly appended entries get sorted against each other; base's
// existing order is never touched. Verified against the real file (67 entries as of
// 2026-08): appVersion "0.0.1" sits at index 8, wedged between two 1.0.x/1.3.x
// entries, and "1.4.151-rc.2" comes AFTER the "1.4.151" final release. Neither is a
// bug to fix here — it's the literal order releases were appended in, and
// skill-bundle-artifacts.ts:146 (`releasedAppVersions[name][revision] ??= appVersion`)
// depends on exactly that order: the first appVersion a revision appears under is the
// one every consumer sees as "released in". Re-sorting the whole array numerically
// would silently reassign that attribution for old revisions — no error, just wrong
// history. If you're tempted to sort the full list "properly", don't; that's the bug.
export function mergeReleaseMapping(baseJson, oursJson, theirsJson) {
  const base = JSON.parse(baseJson)
  const ours = JSON.parse(oursJson)
  const theirs = JSON.parse(theirsJson)
  if (
    base.schemaVersion !== ours.schemaVersion ||
    ours.schemaVersion !== theirs.schemaVersion ||
    !Array.isArray(base.releases) ||
    !Array.isArray(ours.releases) ||
    !Array.isArray(theirs.releases)
  ) {
    return null
  }
  const baseMap = new Map(base.releases.map((entry) => [entry.appVersion, entry]))
  const oursAdded = collectAdded(baseMap, ours.releases)
  const theirsAdded = collectAdded(baseMap, theirs.releases)
  if (oursAdded === null || theirsAdded === null) {
    return null
  }
  const merged = mergeAdded(oursAdded, theirsAdded)
  if (merged === null) {
    return null
  }
  return `${JSON.stringify({ schemaVersion: base.schemaVersion, releases: [...base.releases, ...merged] }, null, 2)}\n`
}

// Falls back to a plain textual 3-way merge (real conflict markers) whenever the
// union rule can't resolve the diff — an existing entry was edited, or both sides
// added the same appVersion with different content.
function fallbackToRealMerge(oursPath, basePath, theirsPath) {
  const result = spawnSync(
    'git',
    [
      'merge-file',
      '-p',
      '-L',
      'ours',
      '-L',
      'base',
      '-L',
      'theirs',
      oursPath,
      basePath,
      theirsPath
    ],
    { encoding: 'utf8' }
  )
  writeFileSync(oursPath, result.stdout ?? '')
  return (result.status ?? 1) === 0 ? 0 : 1
}

export function main([basePath, oursPath, theirsPath]) {
  let merged
  try {
    merged = mergeReleaseMapping(
      readFileSync(basePath, 'utf8'),
      readFileSync(oursPath, 'utf8'),
      readFileSync(theirsPath, 'utf8')
    )
  } catch {
    merged = null
  }
  if (merged === null) {
    return fallbackToRealMerge(oursPath, basePath, theirsPath)
  }
  writeFileSync(oursPath, merged)
  return 0
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exit(main(process.argv.slice(2)))
}
