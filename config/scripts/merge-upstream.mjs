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
import { buildConflictBrief, parseUnmergedEntries } from './merge-conflict-brief.mjs'
import { macDmgMissing, runLocalBuild, runPnpm } from './merge-local-build.mjs'
import { runPostCommitSteps } from './merge-post-commit-order.mjs'
import { describeMergeLineage, runMergedTreeLint } from './merge-tree-guards.mjs'
import { planUpstreamMerge } from './upstream-fork-point.mjs'
import { readMergeMessageTag, runVersionIdentityBackfill } from './upstream-version-identity.mjs'

const TAG = '[merge]'
const BRIEF_FILE = 'orca-merge-conflict-brief.md'
/** This fork's trunk: the merge branch only lands here once an installer actually built. */
const DEFAULT_LAND_BRANCH = 'local/master'

/** Everything the resolver needs and nothing that can finish or undo the merge:
 *  no commit, no merge --abort, no reset/stash/push. Denied calls fail fast in
 *  headless mode rather than hanging on a prompt nobody can answer. */
const RESOLVER_ALLOWED_TOOLS = [
  'Read',
  'Glob',
  'Grep',
  'Edit',
  'Write',
  'TodoWrite',
  'Bash(git status:*)',
  'Bash(git diff:*)',
  'Bash(git log:*)',
  'Bash(git show:*)',
  'Bash(git ls-files:*)',
  'Bash(git ls-tree:*)',
  'Bash(git merge-base:*)',
  'Bash(git add:*)',
  'Bash(git rm:*)',
  'Bash(git checkout --ours:*)',
  'Bash(git checkout --theirs:*)',
  'Bash(rg:*)',
  'Bash(fd:*)',
  'Bash(pnpm exec vitest run:*)',
  // Why: the post-merge self-check runs this, so the resolver must be able to
  // re-run it and confirm its own fix rather than guessing.
  'Bash(pnpm exec oxlint:*)'
]
const RESOLVER_DENIED_TOOLS = [
  'Bash(git commit:*)',
  'Bash(git merge:*)',
  'Bash(git reset:*)',
  'Bash(git stash:*)',
  'Bash(git push:*)',
  'Bash(git rebase:*)',
  'Bash(git cherry-pick:*)'
]

const USAGE = `用法: node config/scripts/merge-upstream.mjs [目标] [选项]

目标:
  (省略)              合并 origin/main
  main                合并 origin/main
  1.4.178 / v1.4.178  合并该 tag 在 main 上的分叉点（自动补 v 前缀）
  <任意 ref>          tag → 远程分支 → 原样解析，按此顺序匹配

tag 目标默认合并的是 git merge-base <tag> <remote>/main，不是 tag 本身：上游的 release
分支从 main 的不同点切出，直接合 tag 会让 merge base 往回退。用 --tag-exact 恢复老行为。
分叉点上没有版本号，合并后会按 tag 回填 package.json 与 release-mapping.json，单独提交一次。

默认无人值守：冲突交给 claude -p（headless）解决，解决完自动提交，全程不需要人盯着。

选项:
  --branch[=<name>]        合并前先建新分支，省略名字时用 merge/<目标>
  --remote=<name>          远程名，默认 origin
  --tag-exact              直接合并 tag 本身，不换算分叉点
  --dry-run                只打印目标解析结果，不建分支、不合并
  --no-fetch               跳过 git fetch
  --allow-dirty            工作区有未提交改动时也继续
  --model=<name>           解决冲突用的模型，默认 opus
  --max-rounds=<n>         无人值守时最多跑几轮 Claude，默认 2
  --timeout=<分钟>         单轮 Claude 的超时，默认 30
  --interactive            改用 Claude Code TUI 人工解决，提交前会询问
  --permission-mode=<mode> 覆盖权限模式，默认 acceptEdits
  --no-claude              有冲突时只打印清单，不启动 Claude
  --commit / --no-commit   是否提交（无人值守默认提交，--interactive 默认询问）
  --no-install             合并后即使 lockfile 变了也不跑 pnpm install
  --build                  合并提交后构建本机平台安装包
  --land[=<分支>]          构建成功后把当前分支合并回该分支，默认 ${DEFAULT_LAND_BRANCH}
  --no-land                构建成功后不做落地合并
  --continue               对已经存在的合并冲突直接进入解决流程
  --abort                  git merge --abort 放弃当前合并
  -h, --help               显示本帮助`

function positiveNumber(arg, raw) {
  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${arg} 需要一个正数`)
  }
  return value
}

export function parseCliArgs(argv) {
  const options = {
    target: undefined,
    branch: undefined,
    createBranch: false,
    remote: 'origin',
    tagExact: false,
    dryRun: false,
    fetch: true,
    allowDirty: false,
    model: 'opus',
    maxRounds: 2,
    timeoutMinutes: 30,
    interactive: false,
    permissionMode: 'acceptEdits',
    useClaude: true,
    autoCommit: undefined,
    install: true,
    build: false,
    land: true,
    landBranch: DEFAULT_LAND_BRANCH,
    landExplicit: false,
    continueMerge: false,
    abort: false,
    help: false
  }
  for (const arg of argv) {
    if (arg === '-h' || arg === '--help') {
      options.help = true
    } else if (arg === '--tag-exact') {
      options.tagExact = true
    } else if (arg === '--dry-run') {
      options.dryRun = true
    } else if (arg === '--no-fetch') {
      options.fetch = false
    } else if (arg === '--allow-dirty') {
      options.allowDirty = true
    } else if (arg === '--no-claude') {
      options.useClaude = false
    } else if (arg === '--interactive') {
      options.interactive = true
    } else if (arg === '--no-install') {
      options.install = false
    } else if (arg === '--commit') {
      options.autoCommit = true
    } else if (arg === '--no-commit') {
      options.autoCommit = false
    } else if (arg === '--build') {
      options.build = true
    } else if (arg === '--no-land') {
      options.land = false
    } else if (arg === '--land') {
      options.landExplicit = true
    } else if (arg.startsWith('--land=')) {
      options.landExplicit = true
      options.landBranch = arg.slice('--land='.length)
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
    } else if (arg.startsWith('--max-rounds=')) {
      options.maxRounds = positiveNumber(arg, arg.slice('--max-rounds='.length))
    } else if (arg.startsWith('--timeout=')) {
      options.timeoutMinutes = positiveNumber(arg, arg.slice('--timeout='.length))
    } else if (arg.startsWith('--permission-mode=')) {
      options.permissionMode = arg.slice('--permission-mode='.length)
    } else if (arg.startsWith('-')) {
      throw new Error(`未知选项 ${arg}`)
    } else if (options.target === undefined) {
      options.target = arg
    } else {
      throw new Error(`只能指定一个合并目标（已有 "${String(options.target)}"，又收到 "${arg}"）`)
    }
  }
  if (options.landExplicit) {
    if (!options.land) {
      throw new Error('--land 和 --no-land 不能同时用')
    }
    if (!options.build) {
      throw new Error('--land 要配合 --build：装包成功才落地。')
    }
  }
  return options
}

/** merge/<target> — the remote prefix would otherwise nest a ref under merge/origin/. */
export function defaultBranchName(targetLabel) {
  return `merge/${targetLabel.replace(/^[^/]+\//, '')}`
}

let repoRoot = process.cwd()
let repoGitDir = ''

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

function lintMergedTree() {
  return runMergedTreeLint(repoRoot, {
    onSkip: (message) => log(`跳过合并后自检：启动 oxlint 失败（${message}）`)
  })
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

function spawnClaude(args, { timeoutMs, interactive }) {
  const spawnOptions = {
    cwd: repoRoot,
    // Why: --print waits ~3s on stdin before giving up, and an unattended run has nothing to send.
    stdio: interactive ? 'inherit' : ['ignore', 'inherit', 'inherit'],
    timeout: timeoutMs,
    killSignal: 'SIGTERM'
  }
  if (process.platform !== 'win32') {
    return spawnSync('claude', args, spawnOptions)
  }
  // Node needs a shell to run claude.cmd; quote anything cmd would otherwise reparse
  // — the tool allowlist entries carry (), * and :.
  const quoted = args.map((arg) =>
    /^[\w./:=-]+$/.test(arg) ? arg : `"${arg.replaceAll('"', '""')}"`
  )
  return spawnSync('claude', quoted, { ...spawnOptions, shell: true })
}

/** claude args for one resolution round: headless by default, TUI under --interactive.
 *  The prompt goes FIRST — --allowedTools/--disallowedTools are variadic and swallow
 *  every following non-flag token, which silently turned the prompt into deny rules. */
export function buildClaudeArgs(options, briefPath) {
  const args = [`请阅读 ${briefPath} 并按其中的说明解决当前仓库的 git 合并冲突。`, '--model']
  args.push(options.model)
  if (options.permissionMode) {
    args.push('--permission-mode', options.permissionMode)
  }
  if (!options.interactive) {
    args.push(
      '--print',
      '--allowedTools',
      RESOLVER_ALLOWED_TOOLS.join(','),
      '--disallowedTools',
      RESOLVER_DENIED_TOOLS.join(',')
    )
  }
  return args
}

function reportConflicts(conflicts) {
  log(`有 ${conflicts.length} 个文件冲突：`)
  for (const conflict of conflicts) {
    console.log(`       ${conflict.path} — ${conflict.label}`)
  }
}

/** Conflicts plus the post-merge self-check. Why the check only runs once the
 *  conflicts are gone: half-merged files are full of markers, so linting them
 *  reports noise instead of the real defect. */
function inspectMergedTree() {
  const conflicts = unmergedEntries()
  return { conflicts, lintFailure: conflicts.length === 0 ? lintMergedTree() : null }
}

/** Runs Claude until the tree is both conflict-free and passing the post-merge
 *  self-check, or the rounds run out. Returns true when clean. */
async function resolveConflicts(options, briefPath, briefContext) {
  // Carries the state the previous round already computed so the lint pass isn't
  // repeated on the way back around.
  let inspected = null
  for (let round = 1; ; round += 1) {
    const { conflicts, lintFailure } = inspected ?? inspectMergedTree()
    inspected = null
    if (conflicts.length === 0 && !lintFailure) {
      return true
    }
    if (conflicts.length > 0) {
      reportConflicts(conflicts)
    }
    if (lintFailure) {
      log('合并后自检失败：Git 自动合并的非冲突区域有 lint 错误')
      console.log(lintFailure)
    }

    if (!options.useClaude) {
      log('--no-claude：请手动解决后运行 `git commit --no-edit`')
      return false
    }

    writeFileSync(
      briefPath,
      buildConflictBrief({
        ...briefContext,
        conflicts,
        lintFailure,
        unattended: !options.interactive,
        round
      }),
      'utf8'
    )
    log(`已写入冲突说明 ${briefPath}`)
    const mode = options.interactive
      ? '交互式 TUI'
      : `无人值守，第 ${round}/${options.maxRounds} 轮`
    log(`启动 Claude Code（--model ${options.model}，${mode}）解决冲突…`)

    const result = spawnClaude(buildClaudeArgs(options, briefPath), {
      interactive: options.interactive,
      timeoutMs: options.interactive ? undefined : options.timeoutMinutes * 60_000
    })
    if (result.error) {
      const hint = result.error.code === 'ENOENT' ? '（PATH 里找不到 claude）' : ''
      throw new Error(`启动 Claude Code 失败${hint}：${result.error.message}`)
    }
    if (result.signal) {
      log(`Claude 被 ${result.signal} 结束（可能是 --timeout=${options.timeoutMinutes} 分钟超时）`)
    }

    inspected = inspectMergedTree()
    if (inspected.conflicts.length === 0 && !inspected.lintFailure) {
      return true
    }
    if (options.interactive) {
      const question =
        inspected.conflicts.length > 0
          ? '仍有文件未解决，再启动一次 Claude 吗？'
          : '合并后自检仍未通过，再启动一次 Claude 吗？'
      if (!process.stdin.isTTY || !(await confirm(question))) {
        log('已保留合并状态：解决后 `git commit --no-edit`，或 `--abort` 放弃。')
        return false
      }
      continue
    }
    if (round >= options.maxRounds) {
      log(`跑满 ${options.maxRounds} 轮仍未收敛，合并状态已保留。`)
      log('接着人工处理：--continue 再跑一轮，--interactive 转人工，或 --abort 放弃。')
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
  if (warnLeftoverMarkers()) {
    log('拒绝提交：先清掉冲突标记，再 `git add` 并 `git commit --no-edit`。')
    return 1
  }
  let shouldCommit = options.autoCommit
  if (shouldCommit === undefined) {
    // Unattended runs commit on their own; the TUI path still asks whoever is watching.
    shouldCommit = options.interactive
      ? process.stdin.isTTY && (await confirm('提交这次合并？'))
      : true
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

/** Fast-forwards (or merges) the just-built branch onto the trunk. Never leaves a half-done
 *  merge behind: a conflicting land aborts and checks the source branch back out. */
function landMergeBranch(options, sourceBranch, gitDir) {
  const target = options.landBranch
  if (tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${target}`]).status !== 0) {
    log(`落地失败：本地没有分支 ${target}（用 --land=<分支> 指定，或 --no-land 跳过）。`)
    return 1
  }
  if (sourceBranch === target) {
    log(`当前就在 ${target} 上，无需落地。`)
    return 0
  }
  if (git(['status', '--porcelain', '--untracked-files=no']) !== '') {
    log(
      `落地失败：工作区有未提交改动，处理干净后 \`git checkout ${target} && git merge ${sourceBranch}\`。`
    )
    return 1
  }
  // A detached HEAD has no branch name to merge; the commit itself works just as well.
  const sourceRef = sourceBranch === 'HEAD' ? git(['rev-parse', 'HEAD']) : sourceBranch
  log(`构建产物已出，落地：${sourceRef} → ${target}`)
  if (gitInherit(['checkout', target]).status !== 0) {
    log(`落地失败：切到 ${target} 失败。`)
    return 1
  }
  if (tryGit(['merge', '--ff-only', sourceRef]).status === 0) {
    log(`${target} 已快进到：${shortLog('HEAD')}`)
    return 0
  }
  // 不能快进说明 target 上有独立提交，退回真合并。
  if (gitInherit(['merge', '--no-edit', sourceRef]).status === 0) {
    log(`已合并到 ${target}：${shortLog('HEAD')}`)
    return 0
  }
  if (mergeInProgress(gitDir)) {
    gitInherit(['merge', '--abort'])
  }
  gitInherit(['checkout', sourceBranch])
  log(`落地失败：${target} 与 ${sourceRef} 有冲突，已还原到 ${sourceBranch}，请手工合并。`)
  return 1
}

/** Why: a merged lockfile/patch leaves node_modules on the pre-merge versions, and the
 *  xterm patch tests fail against it — an unattended run must not hand that over. */
function installIfDependenciesChanged(options) {
  if (!options.install) {
    return 0
  }
  const base =
    tryGit(['rev-parse', '--verify', '--quiet', 'ORIG_HEAD']).status === 0 ? 'ORIG_HEAD' : 'HEAD^1'
  const changed = tryGit([
    'diff',
    '--name-only',
    base,
    'HEAD',
    '--',
    'pnpm-lock.yaml',
    'package.json',
    'config/patches'
  ])
  if (!(changed.stdout ?? '').trim()) {
    return 0
  }
  log('合并动到了 lockfile/依赖补丁：pnpm install')
  return runPnpm(repoRoot, ['install'])
}

/** Merging the fork point brings no version bump: upstream bumps only on the release
 *  branch, so the theirs side matches the merge base and the version silently freezes. */
function backfillIdentity(target, commit) {
  const deps = { runGit: tryGit, runGitInherit: gitInherit, log }
  return runVersionIdentityBackfill({ repoRoot, gitDir: repoGitDir, target, commit }, deps)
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
  const dirty = git(['status', '--porcelain', '--untracked-files=no']) !== ''
  if (dirty && !options.allowDirty && !options.dryRun) {
    throw new Error('工作区有未提交改动：先提交或 stash，或加 --allow-dirty。')
  }
  const plan = planUpstreamMerge(options, { runGit: tryGit, runGitInherit: gitInherit, log })
  if (plan.upToDate) {
    // Consecutive rc tags routinely share one fork point, so this path is normal, not an
    // edge case — and it is the only chance those releases get to update the identity.
    const exitCode = options.dryRun
      ? 0
      : backfillIdentity(plan.target, options.autoCommit !== false)
    return { upToDate: true, exitCode, ...plan }
  }
  if (options.dryRun) {
    log('--dry-run：只做解析，不建分支、不合并。')
    return { dryRun: true, ...plan }
  }
  const branch = options.createBranch ? createBranch(options, plan.target.branchLabel) : undefined
  const merge = gitInherit(plan.mergeArgs)
  return { mergeStatus: merge.status ?? 1, branch, ...plan }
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
  const gitDir = (repoGitDir = git(['rev-parse', '--absolute-git-dir']))
  let branch = git(['rev-parse', '--abbrev-ref', 'HEAD'])

  if (options.abort) {
    if (!mergeInProgress(gitDir)) {
      throw new Error('没有正在进行的合并。')
    }
    return gitInherit(['merge', '--abort']).status ?? 1
  }

  let target = { label: 'MERGE_HEAD', kind: 'ref' }
  let targetCommit = ''
  let lineage = null
  let merged = false
  if (options.continueMerge) {
    if (!mergeInProgress(gitDir)) {
      throw new Error('没有正在进行的合并，去掉 --continue 重跑。')
    }
    targetCommit = shortLog('MERGE_HEAD')
    // versionTag is read now, mid-merge: MERGE_MSG is the only surviving record of which
    // tag this fork point came from, and committing the merge clears it.
    const label = git(['name-rev', '--name-only', '--always', 'MERGE_HEAD'])
    target = { label, kind: 'ref', versionTag: readMergeMessageTag(gitDir) }
    // HEAD still points at the pre-merge commit mid-merge, so this reads the same
    // lineage the original run would have computed.
    lineage = describeMergeLineage('MERGE_HEAD', { runGit: tryGit })
    log(`继续解决 ${branch} 与 ${targetCommit} 的合并冲突`)
  } else {
    const started = startMerge(options, gitDir)
    if (started.upToDate || started.dryRun) {
      return started.exitCode ?? 0
    }
    target = started.target
    targetCommit = started.targetCommit
    branch = started.branch ?? branch
    lineage = started.lineage ?? null
    if (started.mergeStatus === 0) {
      log(`合并完成，无冲突：${shortLog('HEAD')}`)
      merged = true
    } else if (unmergedEntries().length === 0) {
      throw new Error(`git merge 失败（退出码 ${started.mergeStatus}）但没有冲突文件，见上方输出。`)
    }
  }

  // Why a conflict-free merge is checked at all: Git already committed it, so the
  // resolver has nothing to fix in place — but a clean auto-merge can still splice
  // two release lines into a syntax error that must not go on to build or land.
  // The failure is reported here but NOT returned here: runPostCommitSteps returns it,
  // after the backfill has recorded which release this merge is.
  const cleanMergeLint = merged ? lintMergedTree() : null
  if (cleanMergeLint) {
    log('合并无冲突但自检失败：Git 自动合并的非冲突区域有 lint 错误。')
    console.log(cleanMergeLint)
  }

  // A pending lint failure implies `merged`, so this whole block is skipped under one.
  if (!merged) {
    const briefPath = join(gitDir, BRIEF_FILE)
    const clean = await resolveConflicts(options, briefPath, {
      repoRoot,
      branch,
      target,
      targetCommit,
      lineage
    })
    // Both bail-outs below deliberately skip the backfill, and that is not the hole it
    // looks like. The merge is still OPEN here: there is no commit to put the version
    // identity on, package.json edits would land in the resolver's own working set (where
    // its next `git add` can sweep them into the merge commit), and `git merge --abort`
    // would throw them away. No merge commit exists on this path, so the symptom the
    // backfill guards against — a committed merge frozen at the previous release — cannot
    // occur. Do not "fix" this by backfilling here.
    if (!clean) {
      return 1
    }
    const finished = await finishMerge(options, gitDir)
    if (finished !== 0) {
      return finished
    }
  }

  const postMerge = runPostCommitSteps(cleanMergeLint, {
    install: () => installIfDependenciesChanged(options),
    backfill: () => backfillIdentity(target, options.autoCommit !== false),
    log
  })
  if (postMerge !== 0) {
    return postMerge
  }
  if (!options.build) {
    return 0
  }
  const built = runLocalBuild(repoRoot, log)
  if (built !== 0) {
    log('构建失败：不落地，分支保持原样。')
    return built
  }
  if (macDmgMissing(repoRoot)) {
    log('构建脚本退出码为 0，但 dist/ 里没有 dmg：不落地。')
    return 1
  }
  return options.land ? landMergeBranch(options, branch, gitDir) : 0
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
