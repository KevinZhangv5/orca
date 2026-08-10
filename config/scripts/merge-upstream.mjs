#!/usr/bin/env node
/**
 * Merge upstream main (or a released tag) into the current branch, and hand any
 * conflicts to an interactive Claude Code session (opus) instead of leaving the
 * tree half-merged. Optionally builds the local-platform installer afterwards.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { pathToFileURL } from 'node:url'
import {
  buildConflictBrief,
  parseUnmergedEntries,
  resolveMergeTarget
} from './merge-conflict-brief.mjs'

const TAG = '[merge]'
const BRIEF_FILE = 'orca-merge-conflict-brief.md'

const USAGE = `用法: node config/scripts/merge-upstream.mjs [目标] [选项]

目标:
  (省略)              合并 origin/main
  main                合并 origin/main
  1.4.178 / v1.4.178  合并同名 tag（自动补 v 前缀）
  <任意 ref>          tag → 远程分支 → 原样解析，按此顺序匹配

选项:
  --branch[=<name>]        合并前先建新分支，省略名字时用 merge/<目标>
  --remote=<name>          远程名，默认 origin
  --no-fetch               跳过 git fetch
  --allow-dirty            工作区有未提交改动时也继续
  --model=<name>           解决冲突用的模型，默认 opus
  --permission-mode=<mode> 透传给 claude，例如 acceptEdits
  --no-claude              有冲突时只打印清单，不启动 Claude
  --commit / --no-commit   冲突解决后是否自动提交（默认在终端里询问）
  --build                  合并提交后构建本机平台安装包
  --continue               对已经存在的合并冲突直接进入解决流程
  --abort                  git merge --abort 放弃当前合并
  -h, --help               显示本帮助`

export function parseCliArgs(argv) {
  const options = {
    target: undefined,
    branch: undefined,
    createBranch: false,
    remote: 'origin',
    fetch: true,
    allowDirty: false,
    model: 'opus',
    permissionMode: undefined,
    useClaude: true,
    autoCommit: undefined,
    build: false,
    continueMerge: false,
    abort: false,
    help: false
  }
  for (const arg of argv) {
    if (arg === '-h' || arg === '--help') {
      options.help = true
    } else if (arg === '--no-fetch') {
      options.fetch = false
    } else if (arg === '--allow-dirty') {
      options.allowDirty = true
    } else if (arg === '--no-claude') {
      options.useClaude = false
    } else if (arg === '--commit') {
      options.autoCommit = true
    } else if (arg === '--no-commit') {
      options.autoCommit = false
    } else if (arg === '--build') {
      options.build = true
    } else if (arg === '--continue') {
      options.continueMerge = true
    } else if (arg === '--abort') {
      options.abort = true
    } else if (arg === '--branch') {
      options.createBranch = true
    } else if (arg.startsWith('--branch=')) {
      options.createBranch = true
      options.branch = arg.slice('--branch='.length)
    } else if (arg.startsWith('--remote=')) {
      options.remote = arg.slice('--remote='.length)
    } else if (arg.startsWith('--model=')) {
      options.model = arg.slice('--model='.length)
    } else if (arg.startsWith('--permission-mode=')) {
      options.permissionMode = arg.slice('--permission-mode='.length)
    } else if (arg.startsWith('-')) {
      throw new Error(`未知选项 ${arg}`)
    } else if (options.target === undefined) {
      options.target = arg
    } else {
      throw new Error(`只能指定一个合并目标（已有 "${options.target}"，又收到 "${arg}"）`)
    }
  }
  return options
}

/** merge/<target> — the remote prefix would otherwise nest a ref under merge/origin/. */
export function defaultBranchName(targetLabel) {
  return `merge/${targetLabel.replace(/^[^/]+\//, '')}`
}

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

let repoRoot = process.cwd()

function git(args) {
  return execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' }).trim()
}

function tryGit(args) {
  return spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' })
}

function gitInherit(args) {
  return spawnSync('git', args, { cwd: repoRoot, stdio: 'inherit' })
}

function log(message) {
  console.log(`${TAG} ${message}`)
}

function unmergedEntries() {
  return parseUnmergedEntries(tryGit(['status', '--porcelain=v1', '-z']).stdout ?? '')
}

function mergeInProgress(gitDir) {
  return existsSync(join(gitDir, 'MERGE_HEAD'))
}

function shortLog(ref) {
  return git(['log', '-1', '--format=%h %s', ref])
}

async function confirm(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    const answer = await rl.question(`${TAG} ${question} [y/N] `)
    return /^y(es)?$/i.test(answer.trim())
  } finally {
    rl.close()
  }
}

function spawnClaude(args) {
  const spawnOptions = { cwd: repoRoot, stdio: 'inherit' }
  if (process.platform !== 'win32') {
    return spawnSync('claude', args, spawnOptions)
  }
  // Node needs a shell to run claude.cmd; quote so paths with spaces survive cmd parsing.
  const quoted = args.map((arg) =>
    /[\s"^&|<>%]/.test(arg) ? `"${arg.replaceAll('"', '""')}"` : arg
  )
  return spawnSync('claude', quoted, { ...spawnOptions, shell: true })
}

function reportConflicts(conflicts) {
  log(`有 ${conflicts.length} 个文件冲突：`)
  for (const conflict of conflicts) {
    console.log(`       ${conflict.path} — ${conflict.label}`)
  }
}

/** Runs Claude until the tree is conflict-free or the user gives up. Returns true when clean. */
async function resolveConflicts(options, briefPath, briefContext) {
  for (;;) {
    const conflicts = unmergedEntries()
    if (conflicts.length === 0) {
      return true
    }
    reportConflicts(conflicts)

    if (!options.useClaude) {
      log('--no-claude：请手动解决后运行 `git commit --no-edit`')
      return false
    }

    writeFileSync(briefPath, buildConflictBrief({ ...briefContext, conflicts }), 'utf8')
    log(`已写入冲突说明 ${briefPath}`)
    log(`启动 Claude Code（--model ${options.model}）解决冲突…`)

    const claudeArgs = ['--model', options.model]
    if (options.permissionMode) {
      claudeArgs.push('--permission-mode', options.permissionMode)
    }
    claudeArgs.push(`请阅读 ${briefPath} 并按其中的说明解决当前仓库的 git 合并冲突。`)

    const result = spawnClaude(claudeArgs)
    if (result.error) {
      const hint = result.error.code === 'ENOENT' ? '（PATH 里找不到 claude）' : ''
      throw new Error(`启动 Claude Code 失败${hint}：${result.error.message}`)
    }

    if (unmergedEntries().length === 0) {
      return true
    }
    if (!process.stdin.isTTY) {
      log('仍有未解决的冲突，合并状态已保留。')
      return false
    }
    if (!(await confirm('仍有文件未解决，再启动一次 Claude 吗？'))) {
      log('已保留合并状态：解决后 `git commit --no-edit`，或 `--abort` 放弃。')
      return false
    }
  }
}

function warnLeftoverMarkers() {
  const check = tryGit(['diff', '--cached', '--check'])
  const markers = (check.stdout ?? '')
    .split('\n')
    .filter((line) => line.includes('conflict marker'))
  if (markers.length === 0) {
    return false
  }
  log('警告：暂存内容里还有冲突标记：')
  for (const marker of markers) {
    console.log(`       ${marker}`)
  }
  return true
}

async function finishMerge(options, gitDir) {
  if (!mergeInProgress(gitDir)) {
    log(`合并已提交：${shortLog('HEAD')}`)
    return 0
  }
  const hasMarkers = warnLeftoverMarkers()
  let shouldCommit = options.autoCommit
  if (shouldCommit === undefined) {
    shouldCommit = process.stdin.isTTY && !hasMarkers ? await confirm('提交这次合并？') : false
  }
  if (!shouldCommit) {
    log('未提交。检查无误后运行 `git commit --no-edit`。')
    return 1
  }
  const commit = gitInherit(['commit', '--no-edit'])
  if (commit.status !== 0) {
    return commit.status ?? 1
  }
  log(`已提交：${shortLog('HEAD')}`)
  return 0
}

function runLocalBuild() {
  const script = localBuildScript()
  log(`构建本机安装包：pnpm run ${script}`)
  const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
  const build = spawnSync(pnpm, ['run', script], { cwd: repoRoot, stdio: 'inherit' })
  if (build.error) {
    throw new Error(`启动构建失败：${build.error.message}`)
  }
  return build.status ?? 1
}

function createBranch(options, targetLabel) {
  const name = options.branch ?? defaultBranchName(targetLabel)
  if (tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${name}`]).status === 0) {
    throw new Error(`分支 ${name} 已存在：用 --branch=<其他名字> 或先删掉它。`)
  }
  const created = gitInherit(['checkout', '-b', name])
  if (created.status !== 0) {
    throw new Error(`创建分支 ${name} 失败`)
  }
  log(`已切到新分支 ${name}`)
  return name
}

function startMerge(options, gitDir) {
  if (mergeInProgress(gitDir)) {
    throw new Error('已有合并进行中：用 --continue 继续解决，或 --abort 放弃。')
  }
  // Untracked files don't block a merge, so only tracked changes count as dirty.
  if (!options.allowDirty && git(['status', '--porcelain', '--untracked-files=no']) !== '') {
    throw new Error('工作区有未提交改动：先提交或 stash，或加 --allow-dirty。')
  }
  if (options.fetch) {
    log(`git fetch ${options.remote} --tags --prune`)
    const fetched = gitInherit(['fetch', options.remote, '--tags', '--prune'])
    if (fetched.status !== 0) {
      throw new Error('git fetch 失败')
    }
  }

  const target = resolveMergeTarget(options.target, {
    remote: options.remote,
    refExists: (ref) => tryGit(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).status === 0
  })
  const targetCommit = shortLog(target.ref)
  log(`合并目标：${target.label} → ${targetCommit}`)

  if (tryGit(['merge-base', '--is-ancestor', target.ref, 'HEAD']).status === 0) {
    log('当前分支已包含该目标，无需合并。')
    return { upToDate: true, target, targetCommit }
  }

  const pending = git(['rev-list', '--count', `HEAD..${target.ref}`])
  log(`待合入 ${pending} 个提交，最近几个：`)
  console.log(git(['log', '--oneline', '--max-count=10', `HEAD..${target.ref}`]))

  const branch = options.createBranch ? createBranch(options, target.label) : undefined
  const merge = gitInherit(['merge', '--no-edit', target.ref])
  return { mergeStatus: merge.status ?? 1, target, targetCommit, branch }
}

async function main() {
  const options = parseCliArgs(process.argv.slice(2))
  if (options.help) {
    console.log(USAGE)
    return 0
  }

  const toplevel = tryGit(['rev-parse', '--show-toplevel'])
  if (toplevel.status !== 0) {
    throw new Error('当前目录不在 git 仓库里。')
  }
  repoRoot = toplevel.stdout.trim()
  const gitDir = git(['rev-parse', '--absolute-git-dir'])
  let branch = git(['rev-parse', '--abbrev-ref', 'HEAD'])

  if (options.abort) {
    if (!mergeInProgress(gitDir)) {
      throw new Error('没有正在进行的合并。')
    }
    return gitInherit(['merge', '--abort']).status ?? 1
  }

  let target = { label: 'MERGE_HEAD', kind: 'ref' }
  let targetCommit = ''
  let merged = false
  if (options.continueMerge) {
    if (!mergeInProgress(gitDir)) {
      throw new Error('没有正在进行的合并，去掉 --continue 重跑。')
    }
    targetCommit = shortLog('MERGE_HEAD')
    target = { label: git(['name-rev', '--name-only', '--always', 'MERGE_HEAD']), kind: 'ref' }
    log(`继续解决 ${branch} 与 ${targetCommit} 的合并冲突`)
  } else {
    const started = startMerge(options, gitDir)
    if (started.upToDate) {
      return 0
    }
    target = started.target
    targetCommit = started.targetCommit
    branch = started.branch ?? branch
    if (started.mergeStatus === 0) {
      log(`合并完成，无冲突：${shortLog('HEAD')}`)
      merged = true
    } else if (unmergedEntries().length === 0) {
      throw new Error(`git merge 失败（退出码 ${started.mergeStatus}）但没有冲突文件，见上方输出。`)
    }
  }

  if (!merged) {
    const briefPath = join(gitDir, BRIEF_FILE)
    const clean = await resolveConflicts(options, briefPath, {
      repoRoot,
      branch,
      target,
      targetCommit
    })
    if (!clean) {
      return 1
    }
    const finished = await finishMerge(options, gitDir)
    if (finished !== 0) {
      return finished
    }
  }

  return options.build ? runLocalBuild() : 0
}

const isDirectRun =
  process.argv[1] !== undefined && pathToFileURL(process.argv[1]).href === import.meta.url

if (isDirectRun) {
  main()
    .then((code) => {
      process.exitCode = code
    })
    .catch((error) => {
      console.error(`${TAG} ${error.message}`)
      process.exitCode = 1
    })
}
