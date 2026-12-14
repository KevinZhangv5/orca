import { chmod, lstat, readdir, realpath, rm } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { runProcess } from '@orca/process-host'
import { localRepositoryWorktrees } from './local-repository-worktrees.mjs'
import { parseReclaimArguments } from './reclaim-worktree-command.mjs'

const DEPENDENCY_OUTPUTS = ['node_modules']
const BUILD_OUTPUTS = ['out', 'dist', 'build']
const OUTPUTS = [...DEPENDENCY_OUTPUTS, ...BUILD_OUTPUTS]
export const DEFAULT_GENERATED_MIN_AGE_DAYS = 30
export const DEFAULT_BUILD_OUTPUT_MIN_AGE_DAYS = 7
const PACKAGE_ROOTS = [
  [],
  ['mobile'],
  ['native', '*'],
  ['src', 'packages', '*'],
  ['cloud', 'apps', '*'],
  ['cloud', 'packages', '*']
]

async function info(path) {
  try {
    return await lstat(path)
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
      return null
    }
    throw error
  }
}

async function descend(root, parts) {
  let path = root
  for (const part of parts) {
    path = join(path, part)
    if (!(await info(path))?.isDirectory()) {
      return null
    }
    if (await info(join(path, '.git'))) {
      return null
    }
  }
  return path
}

async function packageRoots(worktree) {
  const roots = new Set()
  for (const pattern of PACKAGE_ROOTS) {
    const wildcard = pattern.at(-1) === '*'
    const parent = await descend(worktree, wildcard ? pattern.slice(0, -1) : pattern)
    if (!parent) {
      continue
    }
    const paths = wildcard
      ? (await readdir(parent, { withFileTypes: true }))
          .filter((entry) => entry.isDirectory())
          .map((entry) => [...pattern.slice(0, -1), entry.name])
      : [pattern]
    for (const parts of paths) {
      const path = await descend(worktree, parts)
      if (path && (await info(join(path, 'package.json')))?.isFile()) {
        roots.add(path)
      }
    }
  }
  return roots
}

async function generatedPaths(worktree, buildArtifactsOnly) {
  const outputs = buildArtifactsOnly ? BUILD_OUTPUTS : OUTPUTS
  const paths = new Set(
    [...(await packageRoots(worktree))].flatMap((root) => outputs.map((name) => join(root, name)))
  )
  if (!buildArtifactsOnly) {
    return paths
  }

  for (const parts of [
    ['dist-electron'],
    ['release'],
    ['.cache', 'fixtures'],
    ['.cache', 'typecheck'],
    ['.cache', 'vite'],
    ['mobile', 'ios', 'build'],
    ['mobile', 'android', 'build'],
    ['mobile', 'android', 'app', 'build'],
    ['.build', 'windows-security']
  ]) {
    paths.add(join(worktree, ...parts))
  }
  const native = await descend(worktree, ['native'])
  if (native) {
    for (const entry of await readdir(native, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        paths.add(join(native, entry.name, '.build'))
      }
    }
    for (const name of ['windows-cli-launcher', 'windows-agent-hook']) {
      paths.add(join(native, name, 'target'))
    }
    for (const name of ['windows-registry', 'windows-security']) {
      paths.add(join(native, name, 'bin'))
    }
  }
  const config = await descend(worktree, ['config'])
  if (config) {
    for (const name of await readdir(config)) {
      if (/^tsconfig\..+\.tsbuildinfo$/.test(name)) {
        paths.add(join(config, name))
      }
    }
  }
  return paths
}

async function ignoredAndUntracked(worktree, path, directory) {
  const run = (args) =>
    runProcess({
      program: 'git',
      args: ['-C', worktree, ...args],
      timeoutMs: 30_000,
      maxOutputBytes: 4096,
      killOnOutputLimit: true,
      terminationBarrier: true
    })
  const target = relative(worktree, path).split(sep).join('/')
  const tracked = await run(['--literal-pathspecs', 'ls-files', '--cached', '-z', '--', target])
  if (tracked.code !== 0 || tracked.timedOut || tracked.outputTruncated || tracked.stdout) {
    return false
  }
  const ignored = await run(['check-ignore', '-q', '--', directory ? `${target}/` : target])
  return ignored.code === 0 && !ignored.timedOut && !ignored.outputTruncated
}

function contains(root, path) {
  const part = relative(root, path)
  return part === '' || (!isAbsolute(part) && part !== '..' && !part.startsWith(`..${sep}`))
}

function sameEntry(first, second) {
  return second && first.dev === second.dev && first.ino === second.ino
}

async function containsNestedRepository(root) {
  const pending = [root]
  while (pending.length) {
    const path = pending.pop()
    if (!(await info(path))?.isDirectory()) {
      return true
    }
    const entries = await readdir(path, { withFileTypes: true })
    const names = new Set(entries.map((entry) => entry.name))
    if (
      names.has('.git') ||
      (names.has('HEAD') && names.has('objects') && (names.has('refs') || names.has('config')))
    ) {
      return true
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        pending.push(join(path, entry.name))
      }
    }
  }
  return false
}

async function makeDirectoriesWritable(root) {
  const pending = [root]
  while (pending.length) {
    const path = pending.pop()
    const current = await info(path)
    if (!current?.isDirectory()) {
      continue
    }
    // Package files can be hardlinked into a shared store; only change directory permissions.
    if (process.getuid && current.uid === process.getuid() && !(current.mode & 0o200)) {
      await chmod(path, current.mode | 0o200)
    }
    for (const entry of await readdir(path, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        pending.push(join(path, entry.name))
      }
    }
  }
}

export async function reclaimWorktreeGeneratedFiles({
  repoRoot = process.cwd(),
  apply = false,
  buildArtifactsOnly = false,
  generatedMinAgeDays = DEFAULT_GENERATED_MIN_AGE_DAYS,
  buildOutputMinAgeDays,
  excludeWorktree,
  report = console.log
} = {}) {
  if (!Number.isFinite(generatedMinAgeDays) || generatedMinAgeDays < 0) {
    throw new Error('--generated-min-age-days requires a non-negative number')
  }
  const effectiveBuildMinAgeDays =
    buildOutputMinAgeDays ?? Math.min(DEFAULT_BUILD_OUTPUT_MIN_AGE_DAYS, generatedMinAgeDays)
  if (!Number.isFinite(effectiveBuildMinAgeDays) || effectiveBuildMinAgeDays < 0) {
    throw new Error('--build-min-age-days requires a non-negative number')
  }
  const excluded = buildArtifactsOnly ? [] : [repoRoot, process.cwd()]
  if (excludeWorktree) {
    excluded.push(excludeWorktree)
  }
  const protectedPaths = await Promise.all(excluded.map((path) => realpath(path)))
  const { worktrees } = await localRepositoryWorktrees(repoRoot)
  const now = Date.now()
  const dependencyCutoff = now - generatedMinAgeDays * 86_400_000
  const buildCutoff = now - effectiveBuildMinAgeDays * 86_400_000
  const cutoffFor = (name) => (DEPENDENCY_OUTPUTS.includes(name) ? dependencyCutoff : buildCutoff)
  const candidates = []
  const result = { entries: 0, protected: 0, failed: 0 }
  for (const root of new Set(worktrees)) {
    if (!(await info(root))?.isDirectory()) {
      continue
    }
    const worktree = await realpath(root)
    if (protectedPaths.some((path) => contains(worktree, path))) {
      continue
    }
    for (const path of await generatedPaths(worktree, buildArtifactsOnly)) {
      const relativeParts = relative(worktree, path).split(sep)
      const parentParts = relativeParts.slice(0, -1)
      if (!(await descend(worktree, parentParts))) {
        continue
      }
      const cutoff = buildArtifactsOnly ? buildCutoff : cutoffFor(relativeParts.at(-1))
      const original = await info(path)
      const file = buildArtifactsOnly && path.endsWith('.tsbuildinfo')
      if (!(file ? original?.isFile() : original?.isDirectory()) || original.mtimeMs > cutoff) {
        continue
      }
      if (await ignoredAndUntracked(worktree, path, !file)) {
        candidates.push({ worktree, path, parentParts, original, file, cutoff })
      }
    }
  }

  async function processCandidate({ worktree, path, parentParts, original, file, cutoff }) {
    try {
      if (!(await descend(worktree, parentParts))) {
        result.protected += 1
        return
      }
      const current = await info(path)
      if (
        !sameEntry(original, current) ||
        current.mtimeMs > cutoff ||
        !(await ignoredAndUntracked(worktree, path, !file)) ||
        (!file && (await containsNestedRepository(path)))
      ) {
        result.protected += 1
        return
      }
      if (apply) {
        const parent = await descend(worktree, parentParts)
        const ready = await info(path)
        if (!parent || !sameEntry(original, ready) || ready.mtimeMs > cutoff) {
          result.protected += 1
          return
        }
        try {
          await rm(path, { recursive: !file, force: true })
        } catch (error) {
          // A read-only directory makes rm reject with EACCES under Node but ENOTEMPTY under Bun on macOS.
          if (
            file ||
            !['EACCES', 'EPERM', 'ENOTEMPTY'].includes(error.code) ||
            !(await descend(worktree, parentParts)) ||
            !sameEntry(original, await info(path))
          ) {
            throw error
          }
          await makeDirectoriesWritable(path)
          await rm(path, { recursive: true, force: true })
        }
      }
      result.entries += 1
      report(
        `${apply ? 'removed' : 'would remove'} generated ${file ? 'file' : 'directory'} ${JSON.stringify(path)}`
      )
    } catch (error) {
      result.failed += 1
      report(`failed to remove ${JSON.stringify(path)}: ${error.message}`)
    }
  }
  // Bound filesystem pressure without serializing hundreds of large dependency installs.
  for (let index = 0; index < candidates.length; index += 4) {
    await Promise.all(candidates.slice(index, index + 4).map(processCandidate))
  }
  report(
    `${apply ? 'Removed' : 'Would remove'} ${result.entries} generated path(s); ${result.protected} protected; ${result.failed} failed.`
  )
  if (result.failed) {
    throw new Error('Some generated paths could not be removed; see failures above')
  }
  return result
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const options = parseReclaimArguments(process.argv.slice(2))
  reclaimWorktreeGeneratedFiles(options).catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
