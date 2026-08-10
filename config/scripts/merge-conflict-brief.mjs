/**
 * Pure helpers for merge-upstream.mjs: target-ref resolution, unmerged-status
 * parsing, and the conflict brief handed to the Claude Code session.
 */

// `git status --porcelain` XY codes that mean "unmerged", with a human label.
const UNMERGED_LABELS = {
  DD: '双方都删除 (both deleted)',
  AU: '本地新增、上游修改 (added by us)',
  UD: '上游删除、本地修改 (deleted by them)',
  UA: '上游新增、本地修改 (added by them)',
  DU: '本地删除、上游修改 (deleted by us)',
  AA: '双方都新增 (both added)',
  UU: '双方都修改 (both modified)'
}

const VERSION_SPEC = /^v?\d+\.\d+\.\d+/

// Files this fork patches on purpose; upstream keeps rewriting them, so the
// resolver needs the fork's own rules instead of "take one side".
const FORK_PATCH_GUIDANCE = [
  {
    path: 'src/renderer/src/components/terminal-pane/xterm-bypass-policy.ts',
    note: '这是本 fork 独有的补丁，上游没有。动手前必须读该文件顶部的注释块和 `docs/reference/macos-ime-punctuation.md` 的冲突解决表，按表里的规则合并，不要整块取上游。'
  },
  {
    path: 'package.json',
    note: '`version` 字段一律取上游的值（本 fork 从不手改版本号，本地构建由 getLocalBuildIdentity() 打标）。其他字段按需合并。'
  },
  {
    path: 'pnpm-lock.yaml',
    note: '优先整体取上游版本，解决完 package.json 后跑 `pnpm install --no-frozen-lockfile` 重新生成，不要手工缝合 lockfile。'
  }
]

export function parseUnmergedEntries(porcelainOutput) {
  const fields = porcelainOutput.split('\0')
  const entries = []
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index]
    if (field.length < 4) {
      continue
    }
    const code = field.slice(0, 2)
    // Rename/copy entries carry a second path field; skip it so parsing stays aligned.
    if (code[0] === 'R' || code[0] === 'C') {
      index += 1
    }
    const label = UNMERGED_LABELS[code]
    if (label) {
      entries.push({ code, path: field.slice(3), label })
    }
  }
  return entries
}

function refLabel(ref) {
  return ref.replace(/^refs\/(remotes|tags|heads)\//, '')
}

/**
 * Turn a user-supplied target ("", "main", "1.4.177", "v1.4.177", "release/x")
 * into a concrete ref. `refExists` reports whether a fully-qualified ref resolves.
 */
export function resolveMergeTarget(spec, { remote = 'origin', refExists }) {
  const target = (spec ?? '').trim() || 'main'
  const candidates = []
  const add = (ref, kind) => {
    if (!candidates.some((candidate) => candidate.ref === ref)) {
      candidates.push({ ref, kind })
    }
  }

  if (target === 'main' || target === 'master') {
    add(`refs/remotes/${remote}/${target}`, 'branch')
  }
  if (VERSION_SPEC.test(target)) {
    add(`refs/tags/${target}`, 'tag')
    if (!target.startsWith('v')) {
      add(`refs/tags/v${target}`, 'tag')
    }
  }
  add(`refs/tags/${target}`, 'tag')
  add(`refs/remotes/${remote}/${target}`, 'branch')
  add(target, 'ref')

  for (const candidate of candidates) {
    if (refExists(candidate.ref)) {
      return { ...candidate, spec: target, label: refLabel(candidate.ref) }
    }
  }
  throw new Error(
    `找不到合并目标 "${target}"（试过：${candidates.map((candidate) => candidate.ref).join('、')}）`
  )
}

export function buildConflictBrief({
  repoRoot,
  branch,
  target,
  targetCommit,
  conflicts,
  unattended = false,
  round = 1
}) {
  const conflictPaths = new Set(conflicts.map((conflict) => conflict.path))
  const special = FORK_PATCH_GUIDANCE.filter((entry) => conflictPaths.has(entry.path))

  const lines = [
    '# Git 合并冲突处理任务',
    '',
    `- 仓库：${repoRoot}`,
    `- 当前分支：${branch}`,
    `- 合并目标：${target.label}（${target.kind}）`,
    `- 目标提交：${targetCommit}`,
    `- 冲突文件：${conflicts.length} 个`,
    '',
    '## 冲突清单',
    '',
    ...conflicts.map((conflict) => `- \`${conflict.path}\` — ${conflict.label}`),
    ''
  ]

  if (unattended) {
    lines.push(
      '## 运行方式',
      '',
      '你在**无人值守**模式下运行：没有人会回答问题、批准操作或补做收尾。把冲突一次性解决到底，',
      '不要停下来确认，也不要只描述方案而不动手。工具权限已经收窄到读文件、改文件、以及',
      '`git add` / `git rm` / `git checkout --ours|--theirs` 这几条只读或用于登记解决结果的命令；',
      '越权的命令会被直接拒绝，不要浪费轮次去试。',
      ''
    )
    if (round > 1) {
      lines.push(
        `这是第 ${round} 轮：上一轮结束后上面这些文件仍处于未解决状态。换一条思路，先用`,
        '`git diff` 看清它们当前的实际内容，再把剩下的收掉。',
        ''
      )
    }
  }

  lines.push(
    '## 动手前',
    '',
    '1. 读仓库根目录的 `AGENTS.md`，特别是 Considerations 一节（跨平台、SSH、远程 wire 兼容、Git 版本兼容）。',
    '2. 逐个文件先看清两边各自想做什么，再决定怎么合，不要凭冲突块的形状硬选一边。'
  )

  if (special.length > 0) {
    lines.push('', '## 本 fork 的特例（命中了以下文件）', '')
    for (const entry of special) {
      lines.push(`- \`${entry.path}\`：${entry.note}`)
    }
  }

  lines.push(
    '',
    '## 规则',
    '',
    '- 目标是同时保住本 fork 的本地改动语义和上游的新行为；两边都改了同一处逻辑时，把两边的意图都实现出来。',
    '- 只改冲突文件，不要顺手重构或格式化其他文件。',
    '- 不允许留下任何 `<<<<<<<`、`=======`、`>>>>>>>` 标记。',
    '- 一边删除、另一边修改的文件（deleted by us/them）要先判断上游是不是把它搬到了别处或整块重写，再决定删还是留；决定删就 `git rm`，决定留就补齐上游的改动。',
    '- 解决完一个文件就 `git add` 一个；清单上的每个文件都要处理掉，一个不留。',
    '- **不要** `git commit`，也 **不要** `git merge --abort` —— 提交和放弃都由调用脚本处理。',
    '',
    '## 完成后',
    '',
    '- 用中文列一份清单：每个文件采用了什么方案、丢弃了什么、有没有需要人工复查的地方。',
    unattended
      ? '- 没把握的地方照样要给出一个自洽的解决并 `git add`，但必须在清单里显著标注「需人工复查」并说明疑点 —— 留着不解决会让整个合并停在半路。'
      : '- 如果某个冲突你没有把握，宁可停下来说明，也不要猜一个看起来能编译的版本。'
  )

  return `${lines.join('\n')}\n`
}
