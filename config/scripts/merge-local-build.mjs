/**
 * The local-platform installer build that merge-upstream runs after a merge lands, split
 * out so the merge script itself stays under its max-lines budget.
 */
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

export function localBuildScript(platform = process.platform, arch = process.arch) {
  if (platform === 'darwin') {
    return arch === 'arm64' ? 'build:mac:arm64' : 'build:mac'
  }
  if (platform === 'win32') {
    return 'build:win'
  }
  if (platform === 'linux') {
    return 'build:linux'
  }
  throw new Error(`没有对应 ${platform}/${arch} 的本机构建脚本`)
}

export function runPnpm(repoRoot, args) {
  const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
  const result = spawnSync(pnpm, args, { cwd: repoRoot, stdio: 'inherit' })
  if (result.error) {
    throw new Error(`启动 pnpm ${args.join(' ')} 失败：${result.error.message}`)
  }
  return result.status ?? 1
}

export function runLocalBuild(repoRoot, log) {
  const script = localBuildScript()
  log(`构建本机安装包：pnpm run ${script}`)
  return runPnpm(repoRoot, ['run', script])
}

/** Why: build:mac:arm64 evicts old DMGs first, so an empty dist/ means this run produced nothing
 *  even if electron-builder exited 0 — not something to land on the trunk. */
export function macDmgMissing(repoRoot) {
  if (process.platform !== 'darwin') {
    return false
  }
  try {
    return !readdirSync(join(repoRoot, 'dist')).some((name) => name.endsWith('.dmg'))
  } catch {
    return true
  }
}
