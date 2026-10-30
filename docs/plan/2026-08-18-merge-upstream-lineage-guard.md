# 让无人值守合并感知上游 release 线的非线性

日期：2026-08-18
触发：合并 `v1.4.184` 时发现 `v1.4.183` 不是它的祖先
状态：**已实现**。落地位置见文末。

## 背景事实

上游 `stablyai/orca` 的 release tag **不构成一条线**。切 tag 时会从 `main` 的不同点拉分支，
所以相邻两个版本号之间可能互不包含：

```
v1.4.183 → v1.4.184  独有 86 个提交
v1.4.184 → v1.4.183  独有 29 个提交（两个方向都有独有提交）
```

`v1.4.183` 里的两个 PR（#14258 agent-tui golden、#14260 source-control golden）既不在
`v1.4.184`，也不在 `origin/main` 的历史里——上游在那条线之后放弃了它们。

本 fork 的 `local/master` 已经合入过 `v1.4.183`，所以再合 `v1.4.184` 时，三方合并的
merge-base 会退到更早的共同祖先，`v1.4.183` 独有的改动在 Git 眼里等同于「我们本地新增
的东西」。

## 影响分析：不知道这件事，还能不能合？

**能合。** 三方合并算法本身不受影响，merge-base 算得对，合并一定能跑完。这一点要先说清楚，
否则容易把问题夸大。

但有两个真实风险，其中一个这次已经发生了：

### 风险 1（已发生）：自动合并的非冲突区域产生语法错误

`config/scripts/package-electron-runtime-contract.test.mjs` 里，两条 release 线各自改了
相邻区域。Git 判定不冲突，把两边都保留下来，结果同一个作用域里 `releaseLinuxRunStep` /
`releaseMacRunStep` / `releaseWindowsRunStep` 各被声明了两次——**直接语法错误，整个测试
文件加载失败**。

这段代码不在任何冲突块里。无人值守的 AI 只看冲突清单，永远不会翻到那里。

风险 1 与非线性直接相关：两条线并行演进同一文件，正是「相邻区域各自修改」的高发场景。

### 风险 2（这次没踩中，但迟早会）：AI 无法判断「我们有、上游没有」该保留还是跟随删除

面对一个 add/add 冲突，AI 需要区分三种情况：

| 情况                                        | 正确处理                     |
| ------------------------------------------- | ---------------------------- |
| 本 fork 自己写的                            | 必须保留                     |
| 上游另一条 release 线上的（本次目标线没有） | 通常保留，但要检查引用完整性 |
| 上游主动删除的                              | 跟随删除                     |

当前的 conflict brief 里**没有任何信息能区分这三种**，AI 只能靠冲突块的形状猜。
这次 `package.json` 的 e2e 脚本冲突就属于第二种，取并集是对的，但那是人工判断的结果。

## 改进

### 改进 A：提交合并前跑一次 oxlint（优先级最高）

已验证 `oxlint` 能把重复声明报成 **error**：

```
redecl-probe.mjs:2:9: error: Identifier `step` has already been declared
```

`pnpm run lint` 的第一步就是全仓库 `oxlint`，几秒钟出结果。

在 `merge-upstream.mjs` 的 `finishMerge()` **之前**插一道自检：跑 `pnpm exec oxlint`，
非零退出就拒绝提交，把输出写进下一轮的 brief 让 AI 自己收拾。

这一条的投入产出比最高——它抓的是「AI 根本不会去看的地方」，而不是让 AI 更聪明。

注意只跑 `oxlint` 本身，不跑完整的 `pnpm run lint`：后者串了 type-aware、reliability-gates、
localization 等七八道门禁，耗时太长，而且其中的既有告警（例如 `merge-upstream.mjs:170`
的 `restrict-template-expressions`）会让自检永远红着，失去意义。

### 改进 B：把谱系事实写进 conflict brief

在 `buildConflictBrief()` 里加一节「合并谱系」，由 `merge-upstream.mjs` 在 `startMerge()`
阶段算好后传入：

- 当前分支已包含的最近上游 release tag（`git describe --tags --abbrev=0` 在上游 tag 里筛）
- 该 tag 与本次目标是否互为祖先
- 若不是：「我们有、目标线没有」的上游提交数量与最近若干条 subject

对应给 AI 的规则补一条：

> 目标 tag 与本分支已合入的上一个上游 tag **不在同一条线上**。冲突里「本地有、上游没有」
> 的内容未必是本 fork 的改动，也可能是上一条 release 线带进来的上游代码。这类内容默认
> **保留**，并检查它引用的文件/脚本是否还存在；只有确认上游在目标线上主动删除时才跟随删除。

### 不做的事

- **fetch 失败重试 / 本地 ref 降级**：这次报的 `SSL_ERROR_SYSCALL` 是网络抖动，重试即通。
  虽然脚本在 fetch 失败时直接 `throw`（哪怕目标 tag 本地已存在）确实偏保守，但按当前
  决策不动它。
- **`merge-upstream.mjs:170` 的 lint 告警**：合并之前就存在，不在本轮范围。

## 落地位置

| 文件                                             | 作用                                                                                                                                                        |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `config/scripts/merge-tree-guards.mjs`           | 新模块：`describeMergeLineage()`（谱系比对，git 调用注入以便测试）、`reportLineage()`（合并前的终端警告）、`runMergedTreeLint()`（oxlint 自检）             |
| `config/scripts/merge-conflict-brief.mjs`        | `buildLineageSection()` + brief 新增「合并谱系」和「合并后自检失败」两节                                                                                    |
| `config/scripts/merge-upstream.mjs`              | 合并前算谱系并打印；`inspectMergedTree()` 把 lint 失败纳入「未收敛」；无冲突合并也过一次自检，失败则不构建不落地；解决冲突的工具白名单加 `pnpm exec oxlint` |
| `docs/reference/upstream-release-tag-lineage.md` | 背景与人工合并时的做法                                                                                                                                      |
| `AGENTS.md`                                      | Considerations 新增一节，让每个读它的 agent 常驻知道这件事                                                                                                  |

三层覆盖：脚本自动检测 → brief 当场提示 → AGENTS.md 常驻。人工让 AI 合并时走第三层，无人值守时三层都在。

## 验收

- `buildLineageSection` 的四个用例（祖先 / 非祖先 / 无谱系 / lint 失败）在 `config/scripts/merge-upstream.test.mjs`
- 已验证 `oxlint` 把重复声明报成 error，且 `pnpm exec oxlint` 在本仓库当前状态下是绿的（作为自检基线可用）
