#!/usr/bin/env node
/**
 * Git merge driver for package.json: `version` always takes upstream's value (this
 * fork never edits it by hand; local builds stamp their own identity elsewhere), but
 * every other field still needs a real three-way merge — a dependency conflict must
 * not be swallowed just because it shares a file with `version`.
 *
 * Registered via .gitattributes as `merge=orca-package-version`. Invoked by git as
 * `package-version-merge.mjs %O %A %B` (base, ours, theirs); must write the result to
 * %A and exit 0 on a clean merge, non-zero to leave the conflict for a human.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const VERSION_LINE = /^([ \t]*"version"[ \t]*:[ \t]*")([^"]*)("[ \t]*,?[ \t]*)$/m
// Fixed token so all three sides read identical text on this line, forcing the
// textual 3-way merge to treat it as unchanged instead of a two-way conflict.
const PLACEHOLDER = '0.0.0-orca-merge-version-placeholder'

export function extractVersion(text) {
  return VERSION_LINE.exec(text)?.[2] ?? null
}

export function neutralizeVersion(text) {
  return text.replace(VERSION_LINE, (_line, pre, _value, post) => `${pre}${PLACEHOLDER}${post}`)
}

function runMergeFile(oursPath, basePath, theirsPath) {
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
  return { stdout: result.stdout ?? '', status: result.status ?? 1 }
}

// Falls back to a plain textual 3-way merge (real conflict markers, no placeholder
// text) whenever the `version` line isn't found on all three sides, or the neutralized
// merge still conflicts elsewhere — either way this is no longer a version-only diff.
function fallbackToRealMerge(oursPath, basePath, theirsPath) {
  const real = runMergeFile(oursPath, basePath, theirsPath)
  writeFileSync(oursPath, real.stdout)
  return real.status === 0 ? 0 : 1
}

export function main([basePath, oursPath, theirsPath]) {
  const baseText = readFileSync(basePath, 'utf8')
  const oursText = readFileSync(oursPath, 'utf8')
  const theirsText = readFileSync(theirsPath, 'utf8')
  const theirsVersion = extractVersion(theirsText)

  if (
    theirsVersion === null ||
    extractVersion(baseText) === null ||
    extractVersion(oursText) === null
  ) {
    return fallbackToRealMerge(oursPath, basePath, theirsPath)
  }

  const dir = mkdtempSync(join(tmpdir(), 'orca-pkg-version-'))
  try {
    const neutralBase = join(dir, 'base.json')
    const neutralOurs = join(dir, 'ours.json')
    const neutralTheirs = join(dir, 'theirs.json')
    writeFileSync(neutralBase, neutralizeVersion(baseText))
    writeFileSync(neutralOurs, neutralizeVersion(oursText))
    writeFileSync(neutralTheirs, neutralizeVersion(theirsText))
    const neutralResult = runMergeFile(neutralOurs, neutralBase, neutralTheirs)
    if (neutralResult.status !== 0) {
      return fallbackToRealMerge(oursPath, basePath, theirsPath)
    }
    const merged = neutralResult.stdout.split(PLACEHOLDER).join(theirsVersion)
    writeFileSync(oursPath, merged)
    return 0
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exit(main(process.argv.slice(2)))
}
