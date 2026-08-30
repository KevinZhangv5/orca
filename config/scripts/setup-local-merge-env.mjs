#!/usr/bin/env node
/**
 * Configures this machine for upstream merges: rerere plus the two fork-local merge
 * drivers .gitattributes already points at.
 *
 * Why a script and not documentation: none of this is version-controlled. `.git/config`
 * and `.git/rr-cache/` are per-clone, so every new machine, and every fresh clone on the
 * same machine, silently falls back to hand-resolving conflicts that rerere already knows
 * and to leaving `.gitattributes`' merge= names pointing at drivers git cannot find —
 * which git treats as "use the default driver", with no warning.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const TAG = '[merge-env]'

/**
 * Repo-relative with forward slashes: git runs the driver from the worktree root, and a
 * `.git/config` holding an absolute path breaks the moment the clone moves.
 *
 * The failure mode a relative path buys, verified by hand: in a checkout where
 * `.gitattributes` carries the `merge=orca-*` marks but the script itself is absent,
 * `node config/scripts/…` exits 1 with "cannot find module", git reports CONFLICT — and
 * because the driver never wrote `%A`, the file is left holding OURS verbatim, with no
 * conflict markers in it. It reads exactly like a resolved merge. The theirs side is
 * silently gone. Hits when you check out a commit predating these scripts, or cherry-pick
 * .gitattributes without them.
 *
 * Do NOT "fix" this by appending `|| git merge-file … %A %O %B` to driverCommand. It looks
 * like a free safety net and is not: package-version-merge.mjs deliberately exits non-zero
 * when something OTHER than the version conflicts, having already written the real merged
 * content into %A for a human to finish. A merge-file fallback would overwrite exactly
 * that, trading a narrow failure for a broken contract on the common path.
 *
 * The existence check below only covers the moment setup runs. Nothing here can protect a
 * checkout you switch to afterwards — that is the residual risk, and it is accepted.
 */
export const MERGE_DRIVERS = [
  {
    name: 'orca-package-version',
    description: 'package.json 的 version 冲突时取上游值',
    script: 'config/scripts/package-version-merge.mjs'
  },
  {
    name: 'orca-release-mapping',
    description: 'release-mapping.json 冲突时取并集',
    script: 'config/scripts/release-mapping-merge.mjs'
  }
]

/** `%O %A %B` = base/ours/theirs; the driver writes the result back over `%A`. */
export function driverCommand(script) {
  return `node ${script} %O %A %B`
}

/** Registering a driver whose script is missing is worse than not registering it, so this
 *  runs before anything is written. Only guards setup time — see MERGE_DRIVERS. */
export function missingDriverScripts(repoRoot, exists) {
  return MERGE_DRIVERS.filter((driver) => !exists(join(repoRoot, ...driver.script.split('/'))))
}

export const RERERE_SETTINGS = [
  ['rerere.enabled', 'true'],
  ['rerere.autoupdate', 'true']
]

/**
 * `git rerere train` is a contrib script, not part of core git — 2.52 does not carry it,
 * and it is absent from PATH on a stock install. Detected rather than assumed so a
 * missing trainer degrades to a hint instead of failing the whole setup.
 */
export function findRerereTrainer({ rerereUsage, hasPathTrainer }) {
  if (hasPathTrainer) {
    return { kind: 'contrib' }
  }
  return /\btrain\b/.test(rerereUsage) ? { kind: 'builtin' } : null
}

function log(message) {
  console.log(`${TAG} ${message}`)
}

function git(args, options = {}) {
  return spawnSync('git', args, { encoding: 'utf8', ...options })
}

function setConfig(key, value) {
  if (git(['config', key, value]).status !== 0) {
    throw new Error(`git config ${key} ${value} 失败`)
  }
  return `${key}=${value}`
}

function detectTrainer() {
  return findRerereTrainer({
    rerereUsage: git(['rerere', 'train']).stderr ?? '',
    hasPathTrainer:
      spawnSync('git-rerere-train', ['--help'], { encoding: 'utf8' }).error === undefined
  })
}

/** Seeds rr-cache from merges already in the history, so previously resolved conflicts
 *  replay on the next merge instead of coming back. */
function trainRerere(trainer) {
  if (!trainer) {
    log('跳过 rerere train：本机 git 没有这个子命令（contrib 脚本，未随 git 安装）。')
    log('  想补上：把 git 源码 contrib/rerere-train.sh 放进 PATH 并命名为 git-rerere-train。')
    log('  不影响其余配置——rerere 从此刻起会记录你解的每个冲突，只是不预习历史合并。')
    return false
  }
  // --max-count instead of `| head`: no shell, and it works back to git 2.25.
  const merges = git(['rev-list', '--merges', '--max-count=50', 'HEAD'])
  const shas = (merges.stdout ?? '').split('\n').filter(Boolean)
  if (shas.length === 0) {
    log('跳过 rerere train：当前历史里没有合并提交。')
    return false
  }
  log(`rerere train：用最近 ${shas.length} 个合并提交预热 rr-cache…`)
  const args = trainer.kind === 'builtin' ? ['rerere', 'train', ...shas] : shas
  const command = trainer.kind === 'builtin' ? 'git' : 'git-rerere-train'
  const trained = spawnSync(command, args, { stdio: 'inherit' })
  if (trained.status !== 0) {
    log('rerere train 退出码非 0，rr-cache 可能只预热了一部分。')
    return false
  }
  return true
}

/** Counted off disk rather than via `git rerere gc`, which deletes as it reports. */
function rrCacheCount(gitDir) {
  try {
    return readdirSync(join(gitDir, 'rr-cache')).length
  } catch {
    return 0
  }
}

export function main() {
  const gitDir = git(['rev-parse', '--absolute-git-dir'])
  const toplevel = git(['rev-parse', '--show-toplevel'])
  if (gitDir.status !== 0 || toplevel.status !== 0) {
    throw new Error('当前目录不在 git 仓库里。')
  }
  const missing = missingDriverScripts(toplevel.stdout.trim(), existsSync)
  if (missing.length > 0) {
    const listed = missing.map((driver) => `         ${driver.script}`).join('\n')
    throw new Error(
      `找不到这些 merge driver 脚本，已放弃全部配置（半配的环境比没配更难发现问题）：\n${listed}\n       当前检出可能还没有这些脚本 —— 换到有它们的分支再跑一次。`
    )
  }
  const applied = RERERE_SETTINGS.map(([key, value]) => setConfig(key, value))
  for (const driver of MERGE_DRIVERS) {
    applied.push(setConfig(`merge.${driver.name}.name`, driver.description))
    applied.push(setConfig(`merge.${driver.name}.driver`, driverCommand(driver.script)))
  }
  const trained = trainRerere(detectTrainer())

  log('本机合并环境已配置（写在 .git/config，换机器或重新 clone 需要再跑一次）：')
  for (const entry of applied) {
    console.log(`         ${entry}`)
  }
  const cached = rrCacheCount(gitDir.stdout.trim())
  log(trained ? 'rr-cache 已预热。' : 'rr-cache 未预热，之后解过的冲突仍会被记住。')
  log(`rr-cache 现有 ${cached} 条冲突解法记录。`)
  return 0
}

const isDirectRun =
  process.argv[1] !== undefined && pathToFileURL(process.argv[1]).href === import.meta.url

if (isDirectRun) {
  try {
    process.exitCode = main()
  } catch (error) {
    console.error(`${TAG} ${error.message}`)
    process.exitCode = 1
  }
}
