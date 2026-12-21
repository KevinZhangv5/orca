---
title: 快捷键新建 Agent 选模型、终端无重启快速切模型与侧边栏项目加号新建 Tab 实施计划
date: 2026-12-21
status: planned
target_branch: feat/agent-model-picker-and-sidebar-new-tab
execution_mode: orca-cli-x 并行派发（Neon 统筹/难点 + Helium 标准模块）
---

# 实施计划：快捷键选模型 + 终端原地切模型（Agy/Codex）+ 侧边栏 `+` 改新建 Tab

日期：2026-12-21  
适用执行方式：通过 `/orca-cli-x` 新开会话，采用 **Wave 0（Neon 落定共享浮层与契约）→ Wave 1（3 路零冲突并行，Neon 负责模块二，Helium 负责模块一与模块三）→ Wave 2（收口验收）**  
兼容目标：macOS / Linux / Windows、本地 & 远端 Runtime、单 Worktree & 多 Worktree 侧边栏项目模式

---

## 0. 全局硬约束与 Git 前置流程（开工前由主 Agent 执行，本计划阶段未执行）

### 0.1 必须遵守的硬约束（摘自 `AGENTS.md`）

1. **严控上游合并冲突（核心原则）**：
   - 本仓库是从上游派生、长期独立维护的私有 Fork，**频繁合并上游、永不向上游提交**。
   - 所有新增业务逻辑、状态管理、UI 组件与驱动均放入 **`fork-*` 前缀独立文件**（或 `fork-model-switch/` 独立子目录）。
   - 上游原有文件的每个接入点原则上只保留 **1～5 行极薄调用钩子**；禁止顺手重排 import、重命名变量、格式化无关代码块。
2. **禁止裸跑 `tsc`**：
   - 类型检查统一使用 `pnpm tc:web`（本次全在 renderer 层，不涉及 main/cli 则无需 `tc:node`）；Lint 使用 `pnpm exec oxlint <touched-files>`；收口前统一跑一次 `pnpm check:changed --maxWorkers=2`。
3. **测试克制原则**：
   - 只为高价值纯逻辑写精简单测（频率排序、Agy 模型族聚合、终端草稿提取与软换行还原、Codex 列表解析、超时回滚恢复草稿、目标 Worktree 解析），**不写** UI 按钮点击壳测试或 IPC 胶水测试。
4. **绝不抢焦点**：
   - 任何自动化/CDP 验证一律带 `ORCA_BACKGROUND_LAUNCH=1`。
5. **UI 规范**：
   - 浮层与菜单样式遵循 `docs/STYLEGUIDE.md`，使用 `src/renderer/src/assets/main.css` 已有语义 token 与 `src/renderer/src/components/ui/` 原语。

### 0.2 开工前 Git 分支准备（执行前先核对，勿盲目覆盖）

> **当前仓库现场（2026-12-21 盘点）**：
>
> - 当前分支：`feat/history-search-agent-tabs`（最新提交 `52f8358638e 优化搜索，垂直标签页`）
> - 未提交改动 1 项：`M docs/bug-reproductions/handoff-activity-unread-burst-2026-12-21.md`
> - 本地分支注意：本地**不存在**名为 `master` 的分支，存在 `local/master`（指向较早的 `c4eba1dfb37`，2026-10-03）与 `main`（指向 `6da7b8e9cfe`）。

开工新会话时，主 Agent 按以下顺序操作（**每步先向用户确认分支目标，不得擅自丢弃改动**）：

```bash
# 1. 查看现状并提交当前分支（含本计划文件与未提交改动，若用户确认一并提交）
git status --short
git add docs/bug-reproductions/handoff-activity-unread-burst-2026-12-21.md 30_docs/plans/2026-12-21-agent-model-picker-and-sidebar-new-tab-plan.md
git commit -m "chore: 保存 handoff 与新功能实施计划"

# 2. 合并到基准主分支（与用户确认目标分支名为 local/master 还是新建 master）
# 示例（假设目标是 local/master）：
git checkout local/master
git merge --no-ff feat/history-search-agent-tabs -m "merge: 合入 feat/history-search-agent-tabs"

# 3. 从最新基准切出本轮新功能分支（不另建 worktree，遵循 AGENTS.md 第 1 条）
git checkout -b feat/agent-model-picker-and-sidebar-new-tab
```

> 若后续本计划要与其他 Plan 合并在同一轮分支实施，步骤 3 的分支名可改为本轮统一功能分支名。

### 0.3 `/orca-cli-x` 推荐编排与模型分工（全员 Helium + 最小上下文并发）

执行模式：**单统筹会话（Helium）+ 内部并发 Subagent（Helium）**，避免多独立会话并发跑 `tc:web`/`check:changed` 互相踩踏，同时跑满并发：

| 阶段                             | 角色                    | 模型       | 职责范围                                                                                                                                                                   | 并发关系                        |
| -------------------------------- | ----------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| **Phase 1（立即并发）**          | 统筹 Agent + Subagent C | **Helium** | 统筹 Agent 亲自落定 **Wave 0 共享底座**；同时并发派 **Subagent C** 实现**模块三（侧边栏 `+` 与 `...`）**                                                                   | Wave 0 与模块三零交叉，立即并发 |
| **Phase 2（Wave 0 完成后并发）** | Subagent A + Subagent B | **Helium** | Wave 0 过 `tc:web` + 单测后，统筹 Agent 将 Wave 0 最终导出的接口签名 + 第 7 节预提取契约**直接内联**进 prompt，并发派 **Subagent A（模块一）** 与 **Subagent B（模块二）** | 模块一与模块二零交叉，并发执行  |
| **Phase 3（收口）**              | 统筹 Agent              | **Helium** | 等 A/B/C 全部完成后，做低冲突自检（`git diff --stat`）+ 统一跑一次 `pnpm check:changed --maxWorkers=2`                                                                     | 串行收口                        |

> **子 Agent 最小上下文铁律**：
>
> - 统筹 Agent 已掌握的接口签名、类型定义、实测 PTY 序列与验收标准，**必须直接内联写入子 Agent 的 prompt**，不得把大串“必读只读文件列表”甩给子 Agent 重复读。
> - 子 Agent **只读取自己要修改的上游薄钩子文件**（大文件先定位再读目标段）；不修改的参考文件一律不整篇重读，仅在类型/编译报错时定向搜索单个符号定义。

---

## 1. 跨模块共享契约与文件所有权隔离矩阵

> **铁律**：Wave 1 三个 Worker **禁止**修改同一文件，且对 Wave 0 产出文件**只读不改**（如发现契约缺口须停下上报主 Agent 调整）。

| 负责方                 | 独占新建文件（全部 `fork-*`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 独占薄钩子修改的上游文件（1～5 行）                                                                                                                                                                                                                                        |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Wave 0（共享底座）** | `src/renderer/src/components/agent/fork-model-usage-frequency.ts`<br>`src/renderer/src/components/agent/fork-model-usage-frequency.test.ts`<br>`src/renderer/src/components/agent/fork-model-picker-catalog.ts`<br>`src/renderer/src/components/agent/fork-model-picker-catalog.test.ts`<br>`src/renderer/src/components/agent/ForkQuickModelPickerDialog.tsx`                                                                                                                                                                                                                                                       | 无（纯新增独立文件）                                                                                                                                                                                                                                                       |
| **Worker A（模块一）** | `src/renderer/src/components/terminal/keyboard-shortcuts/fork-agent-shortcut-model-picker.ts`<br>`src/renderer/src/components/terminal/keyboard-shortcuts/ForkAgentShortcutModelPickerHost.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                      | `src/renderer/src/components/terminal/keyboard-shortcuts/agent-tab-shortcut-launch.ts`<br>`src/renderer/src/app-shell/AppRootSurfaces.tsx`                                                                                                                                 |
| **Worker B（模块二）** | `src/renderer/src/components/terminal-pane/fork-model-switch/fork-terminal-draft-stash.ts`<br>`src/renderer/src/components/terminal-pane/fork-model-switch/fork-terminal-draft-stash.test.ts`<br>`src/renderer/src/components/terminal-pane/fork-model-switch/fork-terminal-screen-waiter.ts`<br>`src/renderer/src/components/terminal-pane/fork-model-switch/fork-terminal-model-switch-drivers.ts`<br>`src/renderer/src/components/terminal-pane/fork-model-switch/fork-terminal-model-switch-drivers.test.ts`<br>`src/renderer/src/components/terminal-pane/fork-model-switch/ForkTerminalModelSwitchOverlay.tsx` | `src/renderer/src/components/terminal-pane/controller/TerminalPaneLazyOverlays.tsx`<br>`src/renderer/src/components/terminal-pane/input/terminal-pane-pane-input.ts`                                                                                                       |
| **Worker C（模块三）** | `src/renderer/src/components/sidebar/worktree-list/rows/fork-repo-header-new-tab-button.tsx`<br>`src/renderer/src/components/sidebar/worktree-list/rows/fork-repo-header-new-worktree-item.tsx`<br>`src/renderer/src/components/sidebar/worktree-list/rows/fork-repo-header-target-worktree.ts`<br>`src/renderer/src/components/sidebar/worktree-list/rows/fork-repo-header-target-worktree.test.ts`                                                                                                                                                                                                                 | `src/renderer/src/components/sidebar/worktree-list/rows/SectionHeader.tsx`<br>`src/renderer/src/components/sidebar/worktree-list/rows/repo-header-project-actions.tsx`<br>`src/renderer/src/components/sidebar/worktree-list/rows/RepoHeaderProjectActionsMenuContent.tsx` |

---

## 2. Wave 0 任务卡：共享纯键盘模型 & Effort 选择浮层（Neon 先行）

### 2.1 目标

构建一套模块一和模块二共同复用的纯键盘选模型基础设施：

1. **按使用频次把最常用模型置顶**（例如 Neon、Helium 用得越多越靠前，持久化到 `localStorage`）。
2. **模型行 + Effort 档位聚合**：将各 Agent（尤其是 `antigravity` 把 effort 拼在 slug 末尾如 `gemini-4-neon-high` 的模型）统一聚合成标准行结构。
3. **纯键盘浮层组件 `ForkQuickModelPickerDialog`**：
   - `↑` / `↓`：切换模型（自动滚动到可视区，且切换模型时自动选中该模型的默认 Effort）。
   - `←` / `→`：切换当前高亮模型的 Effort 档位（横向分段胶囊展示，无需鼠标滑动）。
   - 直接键入字母/数字即时过滤模型名，`Backspace` 删除过滤词（**不放普通 `<input>` 抢占左右方向键**，直接由容器捕获键位，确保任何时候 `←`/`→` 始终切 Effort、绝不和光标冲突）。
   - `Enter`：确认选择并记录使用频次；`Esc` 或点遮罩：取消。

### 2.2 必读文件（先读这些，不要全仓乱搜）

- `src/shared/agent-session/options/catalog-providers/agent-session-option-catalog-antigravity.ts`（全文 143 行：`parseAntigravityLevelModelId`、`composeAntigravityLaunchModel`、`ANTIGRAVITY_EFFORT_LEVELS`）
- `src/shared/agent-session/options/catalog-providers/agent-session-option-catalog-claude-codex.ts`（L15-L70、L165-L265：Claude/Codex effort 与模型结构）
- `src/renderer/src/components/agent/launch-settings/use-agent-settings-model-catalog.ts`（全文 253 行：直接复用此 Hook 拉取实时账号模型列表与 seed 兜底）
- `src/shared/agent-session/options/agent-session-option-catalog.ts`（`getAgentSessionOptionCatalog`）
- `src/renderer/src/components/agent/AgentLaunchEffortColumn.tsx`（L1-L40：参考 Effort 样式与标签翻译 helper `nativeChatSessionChoiceLabel`）

### 2.3 接口契约（落定后冻结，供 Worker A / Worker B 只读调用）

1. **`fork-model-usage-frequency.ts`**：
   - `localStorage` key：`'orca.fork.modelUsageFrequency.v1'`
   - 结构：`Record<string, Record<string, { count: number; lastUsedAt: number }>>`（外层 key 为 `TuiAgent`，内层 key 为归一化后的 `familyId`）
   - 导出函数：
     - `normalizeModelFrequencyKey(agent: TuiAgent, modelId: string): string`（对 `antigravity` 用 `parseAntigravityLevelModelId(modelId)?.family ?? modelId`，避免 `gemini-4-neon-high` 和 `gemini-4-neon-medium` 拆开计数）
     - `recordModelUsage(agent: TuiAgent, modelId: string, now?: number): void`（`try/catch` 包裹 `localStorage` 防隐私模式抛错）
     - `readModelUsageMap(agent: TuiAgent): Readonly<Record<string, { count: number; lastUsedAt: number }>>`
     - `sortModelsByUsageFrequency<T extends { frequencyKey: string }>(agent: TuiAgent, items: readonly T[], usageMap?: Readonly<Record<string, { count: number; lastUsedAt: number }>>): T[]`
       - 排序优先级：`count` 降序 → `lastUsedAt` 降序 → 原目录索引升序（稳定排序）。

2. **`fork-model-picker-catalog.ts`**：
   - 导出核心类型：
     ```ts
     export type QuickModelEffortOption = {
       value: string
       label: string
     }

     export type QuickModelChoice = {
       /** 传给 CLI/sessionOptions 的代表模型 ID（如 antigravity 传 family 或默认 level slug，按 resolveModelLaunchSelection 输出） */
       id: string
       /** 归并频率统计键（如 gemini-4-neon） */
       frequencyKey: string
       /** 展示名（如 Gemini Neon、GPT-6.3-Astra） */
       label: string
       /** 可选副标题/说明 */
       description?: string
       /** 该模型支持的 Effort 档位（空数组表示无 Effort 可选） */
       efforts: readonly QuickModelEffortOption[]
       /** 默认 Effort（打开浮层或上下切到该行时自动选中） */
       defaultEffort?: string
       /** 若为 antigravity，保存 effort -> 原始完整 slug 的映射，便于准确拼装参数 */
       slugByEffort?: Readonly<Record<string, string>>
     }

     export type QuickModelSelection = {
       modelId: string
       modelLabel: string
       frequencyKey: string
       effort?: string
     }
     ```
   - 导出纯函数：
     - `buildQuickModelChoices(args: { agent: TuiAgent; catalog?: AgentSessionModelCatalogResult; configuredDefaultModel?: string; configuredDefaultEffort?: string; usageMap?: Readonly<Record<string, { count: number; lastUsedAt: number }>> }): QuickModelChoice[]`
       - **Antigravity 聚合规则**：
         - `agy models`（及 `catalog.models`）会把同一模型按档位列出，例如 `gemini-4-neon-high` (`Gemini Neon (High)`)、`gemini-4-neon-medium` (`Gemini Neon (Medium)`)、`gemini-4-neon-low` (`Gemini Neon (Low)`)、`gemini-4-neon-xhigh` (`Gemini Neon (XHigh)`)。
         - 使用 `parseAntigravityLevelModelId` 按 `family` 聚合为**一行**（展示名去掉末尾 ` (High)`/` (Medium)` 等括号后缀），`efforts` 按 `ANTIGRAVITY_EFFORT_LEVELS` 顺序排序（`low → medium → high → xhigh → max`），`slugByEffort[level] = row.id`。
         - `defaultEffort` 优先取 `configuredDefaultEffort`（若在该模型 `efforts` 内），否则优先 `'high'`（若存在）或 `'medium'` 或首项。
         - 无 level 后缀的模型（如 `gemini-pro-orchestrator-neon` / `Orchestrator (Neon)`）保持单行、`efforts: []`。
       - **Codex / Claude / 其他 Agent 规则**：
         - 直接读取 `catalog.models`（若未就绪则回退 `getAgentSessionOptionCatalog(agent)?.models`），每个模型取其 `effort` 选项列表与 `defaultValue`（`configuredDefaultEffort` 若合法优先）。
       - 最后调用 `sortModelsByUsageFrequency(agent, merged, usageMap)`，让高频模型自动排最前。
     - `resolveQuickModelLaunchSessionOptions(agent: TuiAgent, choice: QuickModelChoice, effort?: string): Record<string, string>`:
       - 若 `agent === 'antigravity'`：若 `effort && choice.slugByEffort?.[effort]` 存在，则 `{ model: choice.slugByEffort[effort], effort }`（注意 `composeAntigravityLaunchModel` 在 `level === effort` 时会直接用该 slug，若直接传 `{ model: choice.slugByEffort[effort] }` 或 `{ model: choice.id, effort }` 需与 `agent-session-option-catalog-antigravity.ts` 的 `composeAntigravityLaunchModel` 保持一致；推荐直接传 `slugByEffort[effort]` 作为 `model` 并同时传 `effort`，由单测验证 `resolveAgentStartupPlanInputs` 输出正确的 `--model` 与 `--effort`！）。
       - 其他 Agent：`{ model: choice.id, ...(effort ? { effort } : {}) }`。

3. **`ForkQuickModelPickerDialog.tsx`**：
   - Props：
     ```ts
     export type ForkQuickModelPickerDialogProps = {
       open: boolean
       agent: TuiAgent
       target: RuntimeClientTarget | null
       title: string
       subtitle?: string
       /** 当前正在使用的模型（用于终端切模型时标出「当前」徽标） */
       currentModelHint?: string
       confirmLabel?: string
       onConfirm: (selection: QuickModelSelection, choice: QuickModelChoice) => void
       onCancel: () => void
     }
     ```
   - 键盘行为（挂载在浮层打开时的 `window` `keydown` capture，且调用 `e.preventDefault(); e.stopPropagation()` 防止穿透到 xterm 或全局快捷键）：
     - `ArrowDown` / `Ctrl+N`：选中下一行模型（循环），同时把 `selectedEffort` 重置为新模型的 `defaultEffort`。
     - `ArrowUp` / `Ctrl+P`：选中上一行模型（循环），同时把 `selectedEffort` 重置为新模型的 `defaultEffort`。
     - `ArrowRight`：当前模型 `efforts` 长度 > 1 时，切到下一个 Effort（不越界或循环）。
     - `ArrowLeft`：当前模型 `efforts` 长度 > 1 时，切到上一个 Effort。
     - `Enter`：若当前有高亮项，调用 `recordModelUsage(agent, choice.frequencyKey)` → `onConfirm(...)`。
     - `Escape`：若搜索词非空先清空搜索词；若搜索词为空调用 `onCancel()`。
     - 可打印单字符（无 Cmd/Ctrl/Alt 修饰，非 IME 组合态）：追加到过滤词；`Backspace` 删最后一个字符。
   - 视觉要点：
     - 居中浮动面板（`max-w-[520px]`），顶部标题栏显示 Agent 名称 + 实时过滤词徽标（若有输入）+ 底部极简键盘提示栏：`↑↓ 选模型 · ←→ 选 Effort · Enter 确认 · Esc 取消`。
     - 每一行左侧为模型名（高频常用 Top 项可带极轻量使用次数小标或置顶自然排序），右侧在**高亮行**直接展开横向 Effort 胶囊组（如 `[Low] [Medium] [High] [XHigh]`，当前选中的胶囊高亮），非高亮行只显示精简默认 Effort 标签保持紧凑。
     - 支持加载态（`useAgentSettingsModelCatalog` 未返回前先展示缓存/seed 列表，若为空显示加载中并允许按 Enter 以默认启动兜底）。

### 2.4 Wave 0 验收命令

```bash
pnpm test src/renderer/src/components/agent/fork-model-usage-frequency.test.ts src/renderer/src/components/agent/fork-model-picker-catalog.test.ts --maxWorkers=2
pnpm exec oxlint src/renderer/src/components/agent/fork-model-usage-frequency.ts src/renderer/src/components/agent/fork-model-picker-catalog.ts src/renderer/src/components/agent/ForkQuickModelPickerDialog.tsx
pnpm tc:web
```

---

## 3. Wave 1 · Worker A 任务卡：模块一（快捷键新建 Agent 选模型 · 推荐 Helium）

### 3.1 目标

用户按任意新建 Agent 快捷键（`tab.newAgent` 如 `⌘N`、`tab.newAgent.antigravity` 如 `⌘⌥T`、`tab.newAgent.codex` 如 `⌘⇧N`、`tab.newAgent.claude` 如 `⌥⇧N` 等，含普通工作区与浮动工作区）时：

- 不直接按默认模型静默启动，而是立即弹出 `ForkQuickModelPickerDialog`。
- 用户用 `↑/↓` 选模型、`←/→` 选 Effort、`Enter` 确认后，带着所选模型和 Effort 启动新 Agent Tab（同时兼容终端模式与原生聊天模式）。
- 按 `Esc` 取消则不新建任何 Tab，且取消 `focusIntent` 恢复原焦点。
- 对于不支持模型选择的 Agent（`!sourceControlActionAgentPicksModel(agent)` 或 catalog 无 modelApply），自动跳过浮层直接走原启动逻辑。

### 3.2 必读文件

- Wave 0 产出：`fork-model-picker-catalog.ts`、`ForkQuickModelPickerDialog.tsx`
- `src/renderer/src/components/terminal/keyboard-shortcuts/agent-tab-shortcut-launch.ts`（全文 67 行：快捷键新建 Agent 的唯一汇聚函数 `launchAgentTab`）
- `src/renderer/src/lib/agent-session/launch/new-tab/launch-agent-in-new-tab-args.ts`（L25-L45：`sessionOptions` / `chatSessionOptions` 传参契约）
- `src/renderer/src/app-shell/AppRootSurfaces.tsx`（L95-L160：全局浮层挂载位置）
- `src/renderer/src/lib/workspace/ownership/worktree-runtime-owner.ts`（查 worktree 对应的 `RuntimeClientTarget`，用于给浮层传正确 host 的 `target`）

### 3.3 详细实现步骤

1. **新建 `src/renderer/src/components/terminal/keyboard-shortcuts/fork-agent-shortcut-model-picker.ts`**：
   - 维护模块级轻量订阅态（`useSyncExternalStore` 风格，不污染上游 Zustand store 类型）：
     ```ts
     export type PendingAgentShortcutModelPick = {
       agent: TuiAgent
       worktreeId: string
       context: AgentTabLaunchContext
     }
     ```
   - `supportsShortcutModelPicker(agent: TuiAgent): boolean`：
     - 复用 `sourceControlActionAgentPicksModel(agent)` 与 `getAgentSessionOptionCatalog(agent)?.modelApply` 判断（确保覆盖 `antigravity`、`codex`、`claude`、`gemini`、`opencode` 等，且无模型能力的 Agent 直通不拦截）。
   - `requestAgentShortcutModelPick(worktreeId, agent, context): boolean`：
     - 若 `!supportsShortcutModelPicker(agent)`，返回 `false` 让上游继续直通启动。
     - 否则写入 `pendingPick` 并通知订阅者弹出浮层，返回 `true`。
   - `confirmAgentShortcutModelPick(selection, choice)`：
     - 清空 `pendingPick`，调用 `resolveQuickModelLaunchSessionOptions(agent, choice, selection.effort)` 得到 `sessionOptions`，调用 `launchAgentInNewTabWithOutcome({ requestId: createNonSecureContextUuid(), focusIntent: context.focusIntent, agent, worktreeId, groupId: context.groupId, sessionOptions, chatSessionOptions: sessionOptions, launchSource: 'shortcut' })`。
   - `cancelAgentShortcutModelPick()`：
     - 调用 `pendingPick.context.focusIntent.cancel()` 并清空 `pendingPick`。

2. **新建 `src/renderer/src/components/terminal/keyboard-shortcuts/ForkAgentShortcutModelPickerHost.tsx`**：
   - 订阅 `fork-agent-shortcut-model-picker.ts`。
   - 当 `pendingPick === null` 时返回 `null`（零渲染开销）。
   - 解析 `target: RuntimeClientTarget`（根据 `pendingPick.worktreeId` 的 runtime environment 判断 `{ kind: 'local' }` 或 `{ kind: 'environment', environmentId }`）。
   - 渲染 `<ForkQuickModelPickerDialog open agent={pendingPick.agent} target={target} title={...} onConfirm={confirmAgentShortcutModelPick} onCancel={cancelAgentShortcutModelPick} />`。

3. **上游薄钩子（严格 1～3 行）**：
   - `src/renderer/src/components/terminal/keyboard-shortcuts/agent-tab-shortcut-launch.ts`：
     - 在 `launchAgentTab` 开头加入：
       ```ts
       if (requestAgentShortcutModelPick(worktreeId, agent, { groupId, focusIntent })) {
         return
       }
       ```
   - `src/renderer/src/app-shell/AppRootSurfaces.tsx`：
     - 在根级浮层区块追加 1 行 `<ForkAgentShortcutModelPickerHost />`。

### 3.4 自测命令

```bash
pnpm exec oxlint src/renderer/src/components/terminal/keyboard-shortcuts/fork-agent-shortcut-model-picker.ts src/renderer/src/components/terminal/keyboard-shortcuts/ForkAgentShortcutModelPickerHost.tsx src/renderer/src/components/terminal/keyboard-shortcuts/agent-tab-shortcut-launch.ts src/renderer/src/app-shell/AppRootSurfaces.tsx
pnpm tc:web
```

---

## 4. Wave 1 · Worker B 任务卡：模块二（终端无重启快速切模型：Agy & Codex · 推荐 Neon）

### 4.1 目标与已实测技术结论

在终端控制台聚焦于运行中的 **Agy** 或 **Codex** 会话时，按下快捷键 **`⌘⌥M`（macOS）/ `Ctrl+Alt+M`（Win/Linux）**（使用 `event.code === 'KeyM'` 避免 macOS Option+M 产出 `µ` 失效；已核实该键位与上游 `src/shared/keybindings/` 全部快捷键零冲突，注意 `⌘⇧M` 已被 `tab.newMarkdown` 占用不可用）：

- 弹出复用的 `ForkQuickModelPickerDialog`。
- 用户纯键盘选定目标模型和 Effort 按 `Enter` 后，**不重启终端进程**，由 Orca 自动完成：
  1. **暂存当前输入框草稿**（即便已输入中文、多行文本也不丢）；
  2. **清空输入框**；
  3. **驱动 TUI 切换目标模型与 Effort**；
  4. **把暂存草稿原样粘回输入框**，焦点回到终端。

> **本机真实 PTY 实测结论（已于 2026-12-21 对本机 `agy 1.6.1` & `codex 0.179.0` 实跑验证，Worker B 直接按此实现，无需猜序列）**：
>
> | 能力                    | `agy` (v1.6.1) 实测结果                                                                                                       | `codex` (v0.179.0) 实测结果                                                                                                                                                                               |
> | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
> | 输入框边界特征          | 底部两条 `─{10,}` 线之间，首行以 `>` 开头                                                                                     | 底部两条 `─{10,}` 线之间，首行以 `›` 开头（空态占位符 `Ask Codex to do anything`）                                                                                                                        |
> | 清空单行草稿            | `Ctrl+A` + `Ctrl+K` (`\x01\x0b`) 立即清空，不触发退出                                                                         | `Ctrl+A` + `Ctrl+K` (`\x01\x0b`) 立即清空，不触发退出                                                                                                                                                     |
> | 清空多行草稿            | 非空态 `Ctrl+C` (`\x03`) 立即清空全部多行，不退出                                                                             | 非空态 `Ctrl+C` (`\x03`) 立即清空全部多行，不退出                                                                                                                                                         |
> | 恢复草稿（含中文+多行） | Bracketed Paste `\x1b[200~<draft>\x1b[201~` 完美还原                                                                          | Bracketed Paste `\x1b[200~<draft>\x1b[201~` 完美还原                                                                                                                                                      |
> | 打开模型选择            | 发送 `/model\r` → 出现 `Keyboard: ↑/↓ Navigate ←/→ Effort`                                                                    | 逐字符发送 `/model`（~15ms/字，避开 paste 判定）+ `\r` → 出现编号列表 `1. ... ↓ enter select · esc back`                                                                                                  |
> | 选模型 + 选 Effort      | 输入模型族名（如 `Gemini Neon`）实时过滤 → `\r` 确认（出现 `Model set to`）→ 再发 `/effort <level>\r`（出现 `Effort set to`） | 解析当前屏幕编号列表定位目标行 → 按对应数字键（或 `↓` N 次 + `\r`）进入 `Select Reasoning Level` → 定位 Effort 行（`max`/`ultra` 先进入 `More reasoning…`）→ 按 **`s`**（仅当前会话生效，不改全局默认！） |

### 4.2 必读文件

- Wave 0 产出：`fork-model-picker-catalog.ts`、`ForkQuickModelPickerDialog.tsx`
- `src/renderer/src/components/terminal-pane/controller/TerminalPaneLazyOverlays.tsx`（L50-L120：可拿到 `controller.activePane`、`controller.activeAgentId`、`controller.isActive`、`controller.paneTransportsRef`、`controller.worktreeId`）
- `src/renderer/src/components/terminal-pane/pty-transport/pty-transport-types.ts`（L190-L240：`PtyTransport.sendInputImmediate` / `sendInput`）
- `src/renderer/src/components/terminal-pane/input/terminal-pane-pane-input.ts`（L190-L245：`attachCustomKeyEventHandler`，需放行 `⌘⌥M` / `Ctrl+Alt+M` 避免 xterm 吃掉或把 `µ` 写进 PTY）
- `src/renderer/src/components/terminal-pane/controller/use-terminal-pane-controller.ts`（确认 `activeAgentId` / `activePane` 来源）

### 4.3 详细实现步骤（独立目录 `src/renderer/src/components/terminal-pane/fork-model-switch/`）

1. **`fork-terminal-draft-stash.ts`**（纯函数可单测）：
   - `extractTerminalComposerDraft(terminal: Terminal, agent: 'antigravity' | 'codex'): { text: string; isMultiline: boolean }`:
     - 读取 `terminal.buffer.active` 的当前可视窗口（从 `baseY` 到 `baseY + rows - 1`）。
     - 从底向上查找最近一对水平分隔线（trim 后由连续 ≥ 10 个 `─` 组成的行）。
     - 提取两条线之间的所有行，利用 `bufferLine.isWrapped` 合并软换行（硬换行保留 `\n`，软换行直接拼接）。
     - 去掉首行前导提示符（`agy` 的 `^>\s?`，`codex` 的 `^›\s?`）及续行缩进（2 空格对齐前缀）。
     - 过滤已知空态占位文本：
       - `codex`：`Ask Codex to do anything` 等以占位提示为主且无用户输入的行；
       - `agy`：空字符串、或 `Auto mode:` / `Type a message` 类占位提示。
     - 返回 `{ text, isMultiline: text.includes('\n') }`。
   - `buildClearDraftSequence(draft: { text: string; isMultiline: boolean }): string | null`:
     - `draft.text.length === 0` → 返回 `null`（**关键防护**：绝不对空输入框发 `Ctrl+C`，避免弹出退出确认）。
     - `!draft.isMultiline` → 返回 `'\x01\x0b'`（`Ctrl+A` + `Ctrl+K`）。
     - `draft.isMultiline` → 返回 `'\x03'`（`Ctrl+C`）。
   - `buildRestoreDraftSequence(text: string): string | null`:
     - 若 `text.length === 0` 返回 `null`，否则返回 `\x1b[200~${text}\x1b[201~`。

2. **`fork-terminal-screen-waiter.ts`**：
   - `readTerminalViewportLines(terminal: Terminal): string[]`：读取当前屏幕全部可视行（`translateToString(true)`）。
   - `waitForTerminalScreen(terminal: Terminal, predicate: (lines: string[], joined: string) => boolean, options: { timeoutMs?: number; settleMs?: number }): Promise<boolean>`:
     - 先立即检查一次；未满足则订阅 `terminal.onWriteParsed` + 兜底 80ms interval，满足后（若配置 `settleMs` 则等一小段渲染防抖）立即 resolve `true`；超时（默认 3000ms）清理监听并 resolve `false`。
   - `sleep(ms: number)` 与 `typeCharsSlowly(transport, text, intervalMs = 15)`（专供 Codex 逐字输入 `/model`）。

3. **`fork-terminal-model-switch-drivers.ts`**（策略注册表，预留其他 Agent 扩展点）：
   - 接口定义：
     ```ts
     export type TerminalModelSwitchDriver = {
       readonly agent: TuiAgent
       execute: (ctx: {
         terminal: Terminal
         transport: PtyTransport
         selection: QuickModelSelection
         choice: QuickModelChoice
       }) => Promise<{ ok: true } | { ok: false; reason: string }>
     }
     ```
   - 统一外层协调器 `runTerminalInPlaceModelSwitch(ctx)`：
     1. 查策略表 `DRIVER_BY_AGENT.get(agent)`，无驱动则直接返回不支持提示。
     2. 读草稿 `const draft = extractTerminalComposerDraft(terminal, agent)`。
     3. 若有草稿，发送 `buildClearDraftSequence(draft)` 并等待输入框变空（最多 500ms）。
     4. 调用 `driver.execute(...)`。
     5. **无论成功还是失败（`try / finally`）**：
        - 若失败，先发送两次 `'\x1b'`（间隔 120ms）确保退出任何残余 TUI 弹窗；
        - 若 `draft.text` 非空，延迟 120ms 后发送 `buildRestoreDraftSequence(draft.text)` 恢复草稿！
     6. 返回结果，由 UI 层在失败时 `toast.warning(...)`（强调“草稿已恢复，可手动输入 /model 切换”）。
   - **`antigravity` Driver 细节**：
     1. `transport.sendInputImmediate('/model\r')`
     2. 等待屏幕出现 `Keyboard:` 或 `Navigate`（超时 3000ms）。
     3. 发送过滤关键词 `selection.modelLabel`（例如 `Gemini Neon`，注意去掉括号内 effort 后缀），等待 180ms 过滤完成并校验当前选中行（以 `>` 标记）包含目标模型名；若未高亮首项但列表中可见，允许用 `↓` 定位。
     4. 发送 `'\r'`，等待屏幕出现 `Model set to`（超时 3000ms）。
     5. 若 `selection.effort` 存在：延迟 120ms 后发送 `/effort ${selection.effort}\r`，等待出现 `Effort set to` 或输入框 `>` 就绪（超时 2500ms）。
   - **`codex` Driver 细节**：
     1. `await typeCharsSlowly(transport, '/model', 15)`，延迟 80ms 后 `transport.sendInputImmediate('\r')`。
     2. 等待屏幕出现 `enter select`（超时 3000ms）。
     3. 纯函数 `parseCodexNumberedMenuItems(lines: string[]): Array<{ index: number; label: string; isSelected: boolean }>` 解析形如 `^\s*[›>]?\s*(\d+)\.\s+(.+)$` 的编号行，模糊/规范化匹配目标 `selection.modelLabel` / `selection.modelId`（忽略大小写与连字符/空格差异）。
        - 若在当前可见编号中且 `index <= 9`：发送 `String(index)`（实测按数字键直接选中并进入 Reasoning Level 子菜单！）。
        - 否则若未在首页可见：发 `↓` 滚动翻页重新解析（最多 15 步），选中后发 `'\r'`。
     4. 等待屏幕出现 `Select Reasoning Level`（超时 3000ms）。
     5. 解析 Reasoning Level 列表（`Low` / `Medium` / `High` / `Extra high` / `More reasoning`）：
        - 若目标 effort（如 `max` / `ultra`）不在首页但存在 `More reasoning`，先选该项展开再解析一次。
        - 计算当前高亮行（`›`）到目标 effort 行的差值，发送对应次数 `↓`（`\x1b[B`）或 `↑`（`\x1b[A`），确认高亮后发送 **`'s'`**（仅应用于当前会话）。
     6. 等待 `Select Reasoning Level` 消失且回到主输入栏（出现 `›` 且无 `esc back`，超时 2500ms）。

4. **`ForkTerminalModelSwitchOverlay.tsx`**：
   - 接收 `{ controller: TerminalPaneController }`，仅在 `controller.isActive` 时监听快捷键：
     - 快捷键判断函数 `isTerminalQuickModelSwitchChord(event: KeyboardEvent, isMac: boolean)`（导出给上游薄钩子复用！）：
       - macOS：`event.metaKey && event.altKey && !event.ctrlKey && !event.shiftKey && event.code === 'KeyM'`
       - Win/Linux：`event.ctrlKey && event.altKey && !event.metaKey && !event.shiftKey && event.code === 'KeyM'`
   - 触发校验：
     - 获取当前激活 pane：`const pane = controller.managerRef.current?.getActivePane()`；
     - 识别运行中的 Agent：`controller.activeAgentId`（若非 `'antigravity'` / `'codex'` 则不拦截或轻提示暂仅支持 Agy / Codex）；
     - 检查是否处于流式生成中（读 `useAppStore.getState().agentStatusByPaneKey.get(...)?.state === 'working'`）：若正在输出则 `toast.info('当前 Agent 正在响应，请待本轮完成后切换模型')` 并中止；
     - 防重入锁 `switchingRef`：切换执行期间不重复打开浮层。
   - 渲染 `<ForkQuickModelPickerDialog ... />`；确认后关闭浮层、恢复终端焦点、执行 `runTerminalInPlaceModelSwitch`，并用轻量 toast 反馈切换结果（成功：`已切换为 Gemini Neon (Medium)`，失败则提示已还原草稿）。

5. **上游薄钩子（严格 1～3 行）**：
   - `src/renderer/src/components/terminal-pane/input/terminal-pane-pane-input.ts`：
     - 在 `resolveXtermKeyEvent` 中（`shouldBypassXtermKeyboardEvent` 之前）加 3 行：若 `isTerminalQuickModelSwitchChord(event, isMac)`，调用 `releaseXtermKeyDownOwnership(pane.terminal)` 并 `return false`（防止 xterm 吞键或输出 `µ`）。
   - `src/renderer/src/components/terminal-pane/controller/TerminalPaneLazyOverlays.tsx`：
     - 底部挂载 1 行 `<ForkTerminalModelSwitchOverlay controller={controller} />`。

### 4.4 自测命令

```bash
pnpm test src/renderer/src/components/terminal-pane/fork-model-switch/fork-terminal-draft-stash.test.ts src/renderer/src/components/terminal-pane/fork-model-switch/fork-terminal-model-switch-drivers.test.ts --maxWorkers=2
pnpm exec oxlint src/renderer/src/components/terminal-pane/fork-model-switch/ src/renderer/src/components/terminal-pane/input/terminal-pane-pane-input.ts src/renderer/src/components/terminal-pane/controller/TerminalPaneLazyOverlays.tsx
pnpm tc:web
```

---

## 5. Wave 1 · Worker C 任务卡：模块三（侧边栏项目行 `+` 改新建 Tab，`...` 加新建 Worktree · 推荐 Helium）

### 5.1 目标

对照用户截图明确改造侧边栏项目行（如 `ai-ops` 行右侧的 `[ ...  + ]`）：

1. **右侧 `+` 按钮**：从「新建 Worktree」改为「新建 Tab」，点击后弹出**与标签栏 `+` 完全相同的菜单**（包含搜索打开的标签页/历史/文件/URL/智能体、终端/浏览器/文件/设置快捷图标栏、以及 Antigravity/Claude/Codex 等 Agent 列表与智能体设置）。
2. **`...` 菜单（及项目行右键菜单）**：增加「新建 Worktree」菜单项，完整保留原有 `onCreateForRepo` 能力与 SSH/远端 host 禁用门控。
3. **最大程度复用上游组件**：直接渲染 `LazyTabBarNewTabMenuContent`，不复制菜单 UI，后续上游更新新建 Tab 菜单时自动继承。

### 5.2 必读文件

- `src/renderer/src/components/sidebar/worktree-list/rows/SectionHeader.tsx`（L360-L413：`RepoHeaderRepoButtons` 调用点及 `single` worktree 来源）
- `src/renderer/src/components/sidebar/worktree-list/rows/repo-header-project-actions.tsx`（全文 357 行：`RepoHeaderMenuScope`、`RepoHeaderProjectActionsMenu`、`RepoHeaderRepoButtons`、`RepoHeaderCreateWorkspaceButton`）
- `src/renderer/src/components/sidebar/worktree-list/rows/RepoHeaderProjectActionsMenuContent.tsx`（全文 161 行：`...` 菜单项列表）
- `src/renderer/src/components/tab-bar/strip/tab-bar-surface.tsx`（L35-L50、L215-L262：`DropdownMenu` + `LazyTabBarNewTabMenuContent` 渲染方式与 `warmTabBarNewTabMenu` 预热）
- `src/renderer/src/components/tab-bar/create-menu/TabBarNewTabMenuContent.tsx`（L26-L42、L250-L342：`TabBarNewTabMenuContentProps` 所需最小字段）
- `src/renderer/src/components/tab-bar/model/use-tab-bar-runtime-model.ts`（确认 `useTabBarRuntimeModel({ worktreeId })` 所需参数）
- `src/renderer/src/components/terminal/tab-lifecycle/use-terminal-create-actions.ts`（参考新建终端/浏览器/文件/`openTabBarEntry` 的 store 调用方式）
- `src/renderer/src/lib/workspace/activation/sidebar-worktree-activation.ts`（`activateWorktreeFromSidebar`，当点击非当前激活项目的 `+` 时先切到目标工作区）

### 5.3 详细实现步骤

1. **新建 `src/renderer/src/components/sidebar/worktree-list/rows/fork-repo-header-target-worktree.ts`（纯函数 + 单测）**：
   - `resolveRepoHeaderNewTabTargetWorktree(args: { repo: Repo; singleWorktreeId?: string; activeWorktreeId: string | null; worktreesByRepo: Record<string, readonly Worktree[] | undefined> }): { worktreeId: string; worktree?: Worktree } | null`:
     1. 若 `singleWorktreeId` 存在（单 worktree 项目折叠模式，对应截图 1 的 `ai-ops`）→ 直接返回该 worktree。
     2. 否则查找 `repoWorktrees = worktreesByRepo[repo.id] ?? []`：
        - 若 `activeWorktreeId` 在 `repoWorktrees` 中 → 返回当前激活的 worktree。
        - 否则优先返回 `isMain` 的 worktree，或 `repoWorktrees[0]`。
     3. 若该 repo 下没有任何 worktree → 返回 `null`（点击 `+` 时安全降级为调用 `onCreateForRepo` 新建 Worktree，或 tooltip 提示新建 Worktree）。

2. **新建 `src/renderer/src/components/sidebar/worktree-list/rows/fork-repo-header-new-tab-button.tsx`**：
   - 渲染与原 `+` 外观完全一致的 `<Button variant="ghost" size="icon-xs" className={REPO_HEADER_ACTION_BUTTON_CLASS} ...><Plus className="size-3" /></Button>`，但改为 `DropdownMenu` Trigger（`modal={false}`）。
   - **关键事件防穿透**：
     - 按钮上保留 `data-repo-header-action=""`、`onClick={(e) => e.stopPropagation()}`、`onKeyDown={stopRepoHeaderKeyboardToggle}`、`onPointerDown={handleRepoHeaderActionPointerDown}`。
     - 菜单外层容器/包装阻止 pointer/click/keydown 冒泡到项目头（复用 `stopRepoHeaderMenuEvent`），避免操作菜单时误折叠项目或触发拖拽。
   - **惰性挂载子组件 `ForkRepoHeaderNewTabMenuHost`**（仅在 `useLatchedOpen(createMenu.newTabMenuOpen)` 后才挂载 hooks，保证侧边栏几十个项目零常驻性能开销！）：
     - 内部调用 `useTabBarRuntimeModel({ worktreeId: targetWorktreeId })` 与 `useTabBarCreateMenuShell()`。
     - 组装 `onNewTerminalTab` / `onNewTerminalWithShell` / `onNewBrowserTab` / `onNewFileTab` / `onOpenFileTab` / `onOpenEntry`：
       - 每个动作执行前，若 `useAppStore.getState().activeWorktreeId !== targetWorktreeId`，先调用 `activateWorktreeFromSidebar(targetWorktreeId, executionHostId)` 激活该工作区；
       - 然后调用与 `use-terminal-create-actions.ts` 一致的 store action（新建终端/浏览器/文件/调用 `openTabBarEntry`）；Agent 列表项由 `TabBarNewTabMenuContent` 内部 `useTabAgentMenuLaunch` 自动在 `targetWorktreeId` 启动（可在关闭菜单回调或 `beforeSurfaceOpen` 确保该工作区被激活显示）。
     - 直接渲染 `<LazyTabBarNewTabMenuContent ... />`，实现与图 2 **100% 像素级与功能级一致**。
   - 若 `targetWorktreeId === null`（无任何 worktree 的空 repo）：回退渲染原 `<RepoHeaderCreateWorkspaceButton ... />`，保证无死按钮。

3. **新建 `src/renderer/src/components/sidebar/worktree-list/rows/fork-repo-header-new-worktree-item.tsx`**：
   - 接收 `{ repo, label, pinHost, hostLocalized, onCreateForRepo }`。
   - 复用 `useRepoSshGate(repo)` 与 `getRepoHeaderCreateState({ repo, label, sshGate }, t)`（继承 SSH 门控与禁用态）。
   - 渲染 `<DropdownMenuItem disabled={Boolean(createState?.disabled)} onSelect={() => onCreateForRepo(repo, { pinHost, hostLocalized })}><GitBranchPlus className="size-3.5" />{...}</DropdownMenuItem>`（标签使用 `t('sidebar.repoHeader.newWorktree', 'New Worktree')` 或复用已有 i18n key）。

4. **上游薄钩子（严格最小修改）**：
   - `SectionHeader.tsx`：给 `<RepoHeaderRepoButtons ... />` 增加 1 个 prop `singleWorktreeId={single?.worktree.id}`；给 `<RepoHeaderMenuScope ... />` 透传 `pinHost={isSingleHostProjectHeader(row)}` 和 `hostLocalized={row.hostId !== undefined}`（共 3 行）。
   - `repo-header-project-actions.tsx`：
     - `RepoHeaderMenuScope` / `RepoHeaderProjectActionsMenu` 透传可选 `pinHost?: boolean`、`hostLocalized?: boolean` 给 `LazyRepoHeaderProjectActionsMenuContent`；
     - `RepoHeaderRepoButtons` 接收 `singleWorktreeId?: string`，将 `<RepoHeaderCreateWorkspaceButton ... />` 替换为 `<ForkRepoHeaderNewTabButton repo={repo} label={label} singleWorktreeId={singleWorktreeId} pinHost={pinHost} hostLocalized={hostLocalized} onCreateForRepo={actions.onCreateForRepo} />`（不删除原 `RepoHeaderCreateWorkspaceButton` 定义，以防外部引用或合并冲突）。
   - `RepoHeaderProjectActionsMenuContent.tsx`：
     - props 增加可选 `pinHost?: boolean`、`hostLocalized?: boolean`；
     - 在 `DropdownMenuContent` 最顶部插入 2 行：`<ForkRepoHeaderNewWorktreeMenuItem ... />` 与 `<DropdownMenuSeparator />`。

### 5.4 自测命令

```bash
pnpm test src/renderer/src/components/sidebar/worktree-list/rows/fork-repo-header-target-worktree.test.ts --maxWorkers=2
pnpm exec oxlint src/renderer/src/components/sidebar/worktree-list/rows/fork-repo-header-target-worktree.ts src/renderer/src/components/sidebar/worktree-list/rows/fork-repo-header-new-tab-button.tsx src/renderer/src/components/sidebar/worktree-list/rows/fork-repo-header-new-worktree-item.tsx src/renderer/src/components/sidebar/worktree-list/rows/SectionHeader.tsx src/renderer/src/components/sidebar/worktree-list/rows/repo-header-project-actions.tsx src/renderer/src/components/sidebar/worktree-list/rows/RepoHeaderProjectActionsMenuContent.tsx
pnpm tc:web
```

---

## 6. Wave 2 收口自检与实测验收清单（主 Agent 执行）

### 6.1 上游低冲突自检（强制按 `AGENTS.md` 第 12 条逐项核对）

执行 `git diff --stat`，确认：

- [ ] 上游原有文件修改清单严格限于第 1 节矩阵中的 7 个文件，且每个上游文件仅含 1～10 行极薄钩子，无无关重排/格式化改动。
- [ ] 所有新增逻辑、状态、UI 均沉淀在 `fork-*` 文件与 `fork-model-switch/` 目录中。
- [ ] 两个入口（快捷键新建 Agent、终端快速切模型）100% 复用同一个 `ForkQuickModelPickerDialog` 与频次排序模块。

### 6.2 自动化门禁

```bash
pnpm check:changed --maxWorkers=2
```

### 6.3 桌面端真实交互验收清单

1. **模块一（快捷键新建 Agent 选模型）**：
   - [ ] 按 `⌘N` / `⌘⌥T`（Antigravity）和 `⌘⇧N`（Codex），均弹出纯键盘模型选择浮层。
   - [ ] 多次选择 Neon / Helium 后重新按快捷键，高频模型自动排在最前面。
   - [ ] `↑/↓` 切模型时自动带上默认 Effort，`←/→` 切 Effort 无需碰鼠标，`Enter` 启动的新会话确认使用选定的模型与 Effort。
   - [ ] 按 `Esc` 取消时不新建 Tab，原焦点不丢失。
2. **模块二（终端原地切模型，不重启）**：
   - [ ] 在 Agy 终端输入框键入单行中文草稿（如 `帮我检查这段代码`）以及多行草稿，按 `⌘⌥M` 切换模型与 Effort → 终端不重启、底部状态栏确认模型与 Effort 已切换、原草稿完整恢复回输入框。
   - [ ] 在 Codex 终端输入框键入中文/多行草稿，按 `⌘⌥M` 切换模型与 Effort → 终端不重启、当前会话已切换（未改写全局默认）、原草稿完整恢复回输入框。
   - [ ] 空输入框状态下按 `⌘⌥M` 切换成功且不误触发 `Ctrl+C` 退出提示。
   - [ ] Agent 正在流式输出时按 `⌘⌥M` 给出礼貌提示、不打断输出。
3. **模块三（侧边栏 `+` 与 `...` 菜单）**：
   - [ ] 点击侧边栏项目行（如 `ai-ops`）右侧 `+`，弹出与标签栏 `+` 完全一致的新建菜单，可搜索、开终端/浏览器/文件、启动各类 Agent，且在非当前工作区上点击也会正确切到该项目工作区建 Tab。
   - [ ] 点击项目行右侧 `...`（及右键项目行），顶部可见「新建 Worktree」并能正常拉起新建 Worktree 流程。

---

## 7. 预提取代码契约与薄钩子定位（供统筹 Agent 直接内联传给子 Agent，避免重复读只读文件）

### 7.1 Wave 0 & 模块一复用接口

- `src/shared/agent-session/options/catalog-providers/agent-session-option-catalog-antigravity.ts`:
  - `ANTIGRAVITY_EFFORT_LEVELS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const`
  - `parseAntigravityLevelModelId(modelId: string): { family: string; separator: '-' | ':'; level: AntigravityEffortLevel } | null`
  - `composeAntigravityLaunchModel(modelId: string, effort: unknown): string`（若 `separator === '-' && parsed.level !== effort` 返回 `parsed.family`，否则返回 `modelId`）
- `src/renderer/src/components/agent/launch-settings/use-agent-settings-model-catalog.ts`:
  - `useAgentSettingsModelCatalog(agent: TuiAgent, target: RuntimeClientTarget | null, selectedModel?: string): { catalog: AgentSessionModelCatalogResult | undefined; usesSeedModels: boolean }`
- `src/shared/source-control/ai/recipes/source-control-action-options.ts`:
  - `sourceControlActionAgentPicksModel(agent: TuiAgent): boolean`
- `src/renderer/src/lib/workspace/ownership/worktree-runtime-owner.ts`:
  - `runtimeEnvironmentIdOrLocalUnlessTwin(state, workspaceId): string | null`（非 null → `{ kind: 'environment', environmentId }`，null → `{ kind: 'local' }`）
- `src/renderer/src/lib/agent-session/launch/new-tab/launch-agent-in-new-tab.ts`:
  - `launchAgentInNewTabWithOutcome({ requestId, focusIntent, agent, worktreeId, groupId, sessionOptions, chatSessionOptions, launchSource })`
- **模块一上游薄钩子 1**：`src/renderer/src/components/terminal/keyboard-shortcuts/agent-tab-shortcut-launch.ts`（L16-L30）
  ```ts
  function launchAgentTab(
    worktreeId: string,
    agent: TuiAgent,
    { groupId, focusIntent }: AgentTabLaunchContext
  ): void {
    if (requestAgentShortcutModelPick(worktreeId, agent, { groupId, focusIntent })) {
      return
    }
    launchAgentInNewTabWithOutcome({ ... })
  }
  ```
- **模块一上游薄钩子 2**：`src/renderer/src/app-shell/AppRootSurfaces.tsx`（在根级浮层区块追加 1 行 `<ForkAgentShortcutModelPickerHost />`）。

### 7.2 模块二复用接口与上游薄钩子

- `controller`（来自 `TerminalPaneLazyOverlays.tsx`）已直接提供：
  - `activeAgentId`（当前激活终端 pane 的 Agent 类型）
  - `activePane`（含 `activePane.id`、`activePane.leafId`、`activePane.terminal` xterm 实例）
  - `isActive`（当前终端 tab 是否激活）
  - `managerRef`（`managerRef.current?.getActivePane()`）
  - `paneTransportsRef`（`paneTransportsRef.current.get(pane.id)` 返回 `PtyTransport`）
  - `worktreeId`、`tabId`
- `PtyTransport`（`src/renderer/src/components/terminal-pane/pty-transport/pty-transport-types.ts`）：
  - `sendInputImmediate(data: string): boolean`（立即按序刷写 PTY，用于发送控制键、`/model`、Bracketed Paste）
  - `sendInput(data: string, inputKind: TerminalInputKind): boolean`
- **模块二上游薄钩子 1**：`src/renderer/src/components/terminal-pane/input/terminal-pane-pane-input.ts`（`resolveXtermKeyEvent` 中，`const shouldBypass = shouldBypassXtermKeyboardEvent(...)` 之前插入 3 行）：
  ```ts
  if (isTerminalQuickModelSwitchChord(event, isMac)) {
    releaseXtermKeyDownOwnership(pane.terminal)
    return false
  }
  ```
- **模块二上游薄钩子 2**：`src/renderer/src/components/terminal-pane/controller/TerminalPaneLazyOverlays.tsx`（在返回 JSX 尾部加 1 行 `<ForkTerminalModelSwitchOverlay controller={controller} />`）。

### 7.3 模块三复用接口与上游薄钩子

- 复用 `TabBarNewTabMenuContent`（`src/renderer/src/components/tab-bar/create-menu/tab-bar-new-tab-menu-preload.ts`）：
  - `LazyTabBarNewTabMenuContent`、`warmTabBarNewTabMenu({ worktreeId, showAgentLaunchItems: true })`
  - `useTabBarRuntimeModel({ worktreeId, groupId })`（返回 `resolvedGroupId`、`mobileEmulatorEnabled`、`managedBrowserCreationEnabled`、`windowsTerminalCapabilities` 等全套 `runtime`）
  - `useTabBarCreateMenuShell()`（返回 `newTabMenuOpen`、`setNewTabMenuOpen` 及焦点恢复回调）
  - `openTabBarEntry(args)`（`src/renderer/src/components/tab-bar/create-entry/tab-create-entry-action.ts`）
  - `activateWorktreeFromSidebar(worktreeId, executionHostId)`（`src/renderer/src/lib/workspace/activation/sidebar-worktree-activation.ts`）
  - `getWorktreeExecutionHostId(worktree, repo)`（`src/shared/execution-host/execution-host.ts`）
- **模块三上游薄钩子 1**：`src/renderer/src/components/sidebar/worktree-list/rows/SectionHeader.tsx`（L390-L405）：
  - 给 `<RepoHeaderMenuScope>` 补 `pinHost={isSingleHostProjectHeader(row)}`、`hostLocalized={row.hostId !== undefined}`；
  - 给 `<RepoHeaderRepoButtons>` 补 `singleWorktreeId={single?.worktree.id}`。
- **模块三上游薄钩子 2**：`src/renderer/src/components/sidebar/worktree-list/rows/repo-header-project-actions.tsx`：
  - `RepoHeaderMenuScope` / `RepoHeaderProjectActionsMenu` 透传可选 `pinHost?: boolean`、`hostLocalized?: boolean` 到 `LazyRepoHeaderProjectActionsMenuContent`；
  - `RepoHeaderRepoButtons` 接收 `singleWorktreeId?: string`，将 `<RepoHeaderCreateWorkspaceButton ... />` 替换为 `<ForkRepoHeaderNewTabButton ... />`（保留原 `RepoHeaderCreateWorkspaceButton` 导出不删）。
- **模块三上游薄钩子 3**：`src/renderer/src/components/sidebar/worktree-list/rows/RepoHeaderProjectActionsMenuContent.tsx`（L65-L100）：
  - props 增加可选 `pinHost?: boolean`、`hostLocalized?: boolean`；
  - 在 `DropdownMenuContent` 最顶部插入 `<ForkRepoHeaderNewWorktreeMenuItem ... />` 和 `<DropdownMenuSeparator />`。
