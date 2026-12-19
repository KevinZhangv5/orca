# 并行开发实施计划：Cmd+Shift+T 恢复 Agent & 聊天/终端无 Fork 双向切换

日期：2026-12-19  
适用场景：新会话启动 3 个 Subagent **完全并行开发**（零文件交叉）+ 主 Agent 收口验收  
兼容目标：本地桌面端、远端 Runtime、iOS App 同步

---

## 0. 全局约束与前置动作（主 Agent 先做，约 1 分钟）

### 必须遵守的硬约束

1. **低上游合并冲突**：三块核心逻辑全部写在**独立新文件**（`fork-*` 前缀），上游原有文件仅保留 **1～5 行极薄调用钩子**。
2. **iOS App / 远端 Runtime 兼容**：**禁止**破坏性修改 `src/shared/remote-runtime/session-graph/runtime-session-contracts.ts` 及任何 mobile RPC schema；所有 tab 的关闭、创建、切换均走标准 runtime / layout / `structured-native-chat` 通道。
3. **禁止用 raw `tsc`**：类型检查一律使用 `pnpm tc:web` / `pnpm tc:node`；不要跑全量测试，子 Agent 只跑自己改动文件的测试与 `oxlint`。
4. **测试克制原则**：遵循 `AGENTS.md`，只为高价值状态机/边界逻辑（10 条上限、去重、空态识别、无 fork 启动参数组装）写精简单测，不写 UI 按钮点击壳测试。

### 开工前主 Agent 执行

1. 还原此前试水改动（本方案不再走 ACP `session/fork`）：
   ```bash
   git checkout -- src/shared/agent-launch/startup/agent-resume-argv.ts
   ```
2. 与用户确认分支（在 `fix/antigravity-chat-to-terminal` 继续，或按 `AGENTS.md` 新建分支）。

---

## 1. 跨模块共享契约（Wave 1 开工前定死，3 个 Subagent 只读遵守）

为了保证 3 个 Subagent 完全并行且零冲突，提前约定以下 2 条跨模块契约：

1. **避免模式互切污染 `Cmd+Shift+T` 历史栈**：
   - **终端关闭**：调用 `closeTab(tabId, { captureRecentlyClosed: false })` 时，模块一**不得**将该终端压入 `Cmd+Shift+T` 栈（模块三关闭被替换的空终端时必须传此参数）。
   - **聊天 tab 关闭**：调用 `closeUnifiedTab(tabId, { recordClose: 'cleanup' })` 时，模块一**不得**将该 `agent-session` tab 压入 `Cmd+Shift+T` 栈（模块二关闭被替换的原聊天 tab 及同会话重复聊天 tab 时必须传 `recordClose: 'cleanup'`）。
2. **文件所有权严格隔离**（任意两个 Subagent 不得修改同一文件，详见下表）：

| Subagent       | 负责模块                                                                   | 独占新建文件                                                                                                                                                                                                                                | 独占薄钩子修改文件                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Subagent A** | 模块一：`Cmd+Shift+T` 恢复 Agent 会话（终端 + 原生聊天 + 主进程/iOS 兼容） | `src/renderer/src/store/terminals/tabs/fork-recently-closed-agent-reopen.ts`<br>`src/renderer/src/store/terminals/tabs/fork-recently-closed-agent-reopen.test.ts`<br>`src/main/runtime/session-tabs/reopen/fork-closed-agent-tab-reopen.ts` | `src/renderer/src/store/terminals/retirement/terminal-tab-close.ts`<br>`src/renderer/src/store/terminals/tabs/recently-closed-terminal-tabs.ts`<br>`src/renderer/src/store/slices/tabs/tabs-close-actions.ts`<br>`src/renderer/src/store/slices/tabs/recently-closed-tabs.ts`<br>`src/main/runtime/session-tabs/reopen/closed-tab-reopen-stack.ts`<br>`src/main/runtime/session-tabs/reopen/closed-tab-reopen.ts`<br>`src/main/runtime/session-tabs/reopen/closed-tab-reopen-runtime.ts` |
| **Subagent B** | 模块二：聊天模式 → 终端模式无 Fork 直接复用原会话                          | `src/renderer/src/components/tab-bar/session-actions/fork-chat-to-terminal-direct-resume.ts`<br>`src/renderer/src/components/tab-bar/session-actions/fork-chat-to-terminal-direct-resume.test.ts`                                           | `src/renderer/src/components/native-chat/pane/actions/NativeChatPaneHeader.tsx`<br>`src/renderer/src/components/native-chat/pane/actions/NativeChatResumeInCliButton.tsx`<br>`src/renderer/src/components/tab-bar/terminal-tabs/SortableTabContextMenu.tsx`<br>`src/renderer/src/components/tab-bar/session-actions/TabSessionSurfaceSwitchMenuItems.tsx`（若右键菜单逻辑在此）                                                                                                          |
| **Subagent C** | 模块三：空控制台 Agent 立即显示「在聊天中继续」并切入原生聊天              | `src/renderer/src/components/tab-bar/session-actions/fork-empty-cli-to-chat-switch.ts`<br>`src/renderer/src/components/tab-bar/session-actions/fork-empty-cli-to-chat-switch.test.ts`                                                       | `src/renderer/src/components/terminal-pane/chat/TerminalPaneResumeInChatButton.tsx`<br>`src/renderer/src/components/terminal-pane/controller/use-terminal-pane-chat-projection.ts`（以及 `TerminalContextMenu.tsx` 若右键菜单需同步空态）                                                                                                                                                                                                                                                |

---

## 2. Subagent A 任务卡：模块一（`Cmd+Shift+T` 恢复已关闭 Agent 会话）

### 目标

让 `Cmd+Shift+T` 恢复已关闭的 Agent 标签页时，对齐「重启软件恢复旧 Session」体验：

- 终端跑过 Agent：直接用原会话 resume 命令重新拉起该 Agent 会话（普通终端仍恢复干净 shell）。
- 原生聊天 `agent-session` tab：关闭时进入同工作区 MRU 栈，按 `Cmd+Shift+T` 直接重新打开原聊天会话。
- 仅存内存（不落盘），每个工作区上限 **10 条**，工作区重命名时同步 rebase 路径，工作区移除时清空。
- 兼容主进程 / 远端 Runtime / iOS App（不改 `RuntimeSessionTabsReopenClosedResult` 既有字段）。

### 必读文件（先读这些，不要全仓乱搜）

- `src/renderer/src/store/terminals/tabs/recently-closed-terminal-tabs.ts`（全文，104 行：现有终端关闭快照结构与 `reopenClosedTerminalTab`）
- `src/renderer/src/store/terminals/retirement/terminal-tab-close.ts`（L85-L150：`capturedSnapshot` 构造与 `pushClosedTerminalTabSnapshot` 调用点）
- `src/renderer/src/store/slices/tabs/recently-closed-tabs.ts`（全文，76 行：跨类型 MRU 栈 `RecentlyClosedTabKind` 与 `reopenClosedTab`）
- `src/renderer/src/store/slices/tabs/tabs-close-actions.ts`（L75-L130、L230-L302：`agent-session` 关闭路径与现成的 `reopenChatTab` helper）
- `src/renderer/src/lib/agent-session/identity/pane-agent-conversations.ts`（L39-L110：`collectAgentPaneConversations`、`resolvePaneLastAgentConversation`）
- `src/shared/ai-vault/resume/ai-vault-resume-startup.ts`（L38-L130：`buildAiVaultLocalResumeStartup`、`AiVaultResumeCommandSession`）
- `src/renderer/src/lib/agent-session/resume/history/launch-ai-vault-session-and-reveal.ts`（复用现有的终端 resume 启动函数）
- `src/main/runtime/session-tabs/reopen/closed-tab-reopen-stack.ts`（L15-L135）
- `src/main/runtime/session-tabs/reopen/closed-tab-reopen.ts`（L45-L215）
- `src/main/runtime/session-tabs/reopen/closed-tab-reopen-runtime.ts`（L110-L202）

### 详细实现要求

1. **新建 `src/renderer/src/store/terminals/tabs/fork-recently-closed-agent-reopen.ts`**：
   - 定义内存态轻量元数据（与 `ClosedTerminalTabSnapshot` 搭配，或通过模块内 `Map<worktreeId, ...>` 维护，上限 `10` 条/worktree，避免污染上游 Zustand state 类型定义）：
     - `ClosedAgentTerminalMeta`：`agent`（`TuiAgent`）、`providerSession`（可选 `AgentProviderSessionMetadata`）、`cwd`、`executionHostId`。
     - `ClosedNativeChatRecord`：`sessionId`、`agent`、`executionHostId`、`customTitle`、`color`、`position`。
   - **捕获终端 Agent**：`captureClosedTerminalAgentMeta(state, worktreeId, tabId)`：
     - 依次查 `collectAgentPaneConversations(state, isResumableOrTuiAgent, { tab: { worktreeId, tabId }, includeLastReported: true })`、`state.agentStatusByPaneKey`、`state.sleepingAgentSessionsByPaneKey`、`tab.agentLaunchPane`。
     - 非 Agent 普通终端返回 `null`（不改变上游普通终端恢复行为）。
   - **恢复终端 Agent**：`reopenClosedAgentTerminalSnapshot(get, worktreeId, snapshot)`：
     - 若有 `providerSession` 且支持 `getAgentResumeArgv(agent, providerSession)`：调用 `buildAiVaultLocalResumeStartup` + 终端启动路径在 `snapshot.position` 恢复原会话，还原 `customTitle / color`。
     - 若曾启动 Agent 但无 `providerSession`（空 Agent）：按该 Agent 默认启动命令在 `snapshot.startupCwd` 重开。
     - 若恢复失败：安全降级为普通终端恢复，不抛未捕获异常。
   - **捕获/恢复原生聊天**：
     - `recordClosedNativeChatTab(state, worktreeId, tab, opts)`：仅在 `opts?.recordClose !== 'cleanup'` 且非 provisional 取消时记录，同时向 `recentlyClosedTabKindsByWorktree` 压入 `'agent-session'`。
     - `reopenClosedNativeChatTab(get, worktreeId)`：弹出最新 `ClosedNativeChatRecord`，调用 `openDesktopStructuredSession` / `openStructuredAgentSessionProvisionalTab` 重新打开原 `sessionId` 会话，并尽量还原位置/标题。
2. **原有文件薄钩子（严格 1～5 行）**：
   - `terminal-tab-close.ts`：构造 `capturedSnapshot` 时附带调用 `captureClosedTerminalAgentMeta`（仅在 `closeReason === 'user' && opts?.captureRecentlyClosed !== false`）。
   - `recently-closed-terminal-tabs.ts`：`reopenClosedTerminalTab` 弹出 snapshot 后，若携带 Agent 元数据则优先交由 `reopenClosedAgentTerminalSnapshot` 处理。
   - `tabs-close-actions.ts`：关闭 `agent-session` tab 时调用 `recordClosedNativeChatTab`。
   - `recently-closed-tabs.ts`：`RecentlyClosedTabKind` 增加 `'agent-session'`，`reopenClosedTab` 分支调用 `reopenClosedNativeChatTab`。
3. **主进程 / iOS 兼容（`fork-closed-agent-tab-reopen.ts` + 薄钩子）**：
   - 在 `closed-tab-reopen-stack.ts` / `closed-tab-reopen.ts` / `closed-tab-reopen-runtime.ts` 通过薄钩子委托到 `fork-closed-agent-tab-reopen.ts`，使 main-owned workspace 的 `session.tabs.reopenClosed` 也能恢复 Agent 终端与聊天 tab，同时保持返回值契约 `RuntimeSessionTabsReopenClosedResult` 完全不变。

### 自测命令

```bash
pnpm test src/renderer/src/store/terminals/tabs/fork-recently-closed-agent-reopen.test.ts --maxWorkers=2
pnpm exec oxlint src/renderer/src/store/terminals/tabs/fork-recently-closed-agent-reopen.ts src/main/runtime/session-tabs/reopen/fork-closed-agent-tab-reopen.ts
pnpm tc:web && pnpm tc:node
```

---

## 3. Subagent B 任务卡：模块二（聊天模式 → 终端模式无 Fork 直接复用原会话）

### 目标

让 **AGY、Claude、Codex 等所有支持 `getAgentResumeArgv` 的 Agent** 在聊天模式右上角和右键菜单都显示「在终端中继续」，点击后：

- **不 fork**（不调 `--fork-session` / `codex fork` / ACP `session/fork`），避免制造重复会话副本。
- **原地替换**：关掉当前聊天 tab 及同工作区/同会话重复打开的其他聊天 tab（等待会话干净停掉，避免双端并发写冲突；并传 `recordClose: 'cleanup'` 避免污染 `Cmd+Shift+T` 栈），在原位置直接用原 `providerSessionId` 启动终端 resume。
- **空聊天兜底**：若当前聊天页尚未产生 `providerSessionId`，关闭原聊天页并在同位置直接开该 Agent 的新终端，不报错。
- **iOS 兼容**：走标准 `closeUnifiedTab` 与终端启动通道，iOS App 同步移除旧聊天 tab 并显示新终端 tab。

### 必读文件（先读这些，不要全仓乱搜）

- `src/shared/agent-launch/startup/agent-resume-argv.ts`（L30-L115：`getAgentResumeArgv` 支持的全部 `ResumableTuiAgent`；注意 `antigravity` 用 `{ key: 'conversation_id', id }` -> `['agy', '--conversation', id]`）
- `src/shared/ai-vault/resume/ai-vault-resume-startup.ts`（L38-L135：`buildAiVaultLocalResumeStartup`、`getAiVaultAgentProviderSession`）
- `src/renderer/src/components/native-chat/pane/actions/NativeChatPaneHeader.tsx`（L120-L135：`NativeChatResumeInCliButton` 门控点）
- `src/renderer/src/components/native-chat/pane/actions/NativeChatResumeInCliButton.tsx`（全文，115 行）
- `src/renderer/src/components/tab-bar/session-actions/native-chat-cli-fork-run.ts`（全文，242 行：参考 pending 锁、host settings 读取、`launchAiVaultSessionAndReveal` 调用方式）
- `src/renderer/src/components/tab-bar/session-actions/tab-session-history-switch.ts`（L135-L210：`resolveNativeChatCliForkIdentity`、`lookupTabSessionHistoryRow`）
- `src/renderer/src/components/tab-bar/terminal-tabs/SortableTabContextMenu.tsx`（L115-L150）
- `src/renderer/src/components/tab-bar/session-actions/TabSessionSurfaceSwitchMenuItems.tsx`（核对右键菜单「在终端中继续」如何调用）
- `src/renderer/src/lib/agent-session/resume/history/ai-vault-session-fork-startup.ts`（全文，88 行：`readAiVaultCliForkLaunchSettings`、`resolveAiVaultResumeHost`）

### 详细实现要求

1. **新建 `src/renderer/src/components/tab-bar/session-actions/fork-chat-to-terminal-direct-resume.ts`**：
   - `canDirectResumeChatInTerminal(agent: AgentType | undefined): boolean`：
     - 用 `isResumableTuiAgent(agent)`（覆蓋 `antigravity`、`claude`、`codex`、`gemini`、`opencode` 等所有支持 `getAgentResumeArgv` 的 Agent），不再依赖 `agentForksConversations`。
   - `resolveDirectResumeChatIdentity(state, { tab, nativeChat })`：
     - 参考 `resolveNativeChatCliForkIdentity`，把 `agentForksConversations` 替换为 `canDirectResumeChatInTerminal`，校验工作区路径与 host scope。
   - `useDirectResumeChatPending(subject)`：与 `useNativeChatCliForkPending` 同款的 `useSyncExternalStore` 防重入状态。
   - `runDirectResumeChatInTerminal({ tab, nativeChat, agent, onComplete })`：
     1. 防重入 pending 锁（`executionHostScope + sessionId`）。
     2. 读取启动设置 `readAiVaultCliForkLaunchSettings`（保证远程 paired host 用远端配置而非本机配置）。
     3. 解析当前聊天会话的 `providerSessionId`（先查本地 structured session 状态/缓存，或通过 `lookupTabSessionHistoryRow` 查到对应的 `AiVaultSession`，拿 `sessionId` / `filePath` / `cwd` / `codexHome`）。
     4. 记录原聊天 tab 的位置（`groupId`、`index` / `afterTabId`）。
     5. 找出同工作区中所有指向同一聊天 `sessionId`（或同一 `providerSessionId`）的 `agent-session` tab；如果会话正在流式生成，先触发停止/等待其退场，再逐一调用 `closeUnifiedTab(id, { recordClose: 'cleanup', preserveWorktreeSelection: true })`。
     6. 构造启动参数：
        - 有 `providerSessionId`：调用 `buildAiVaultLocalResumeStartup({ session, host, settings, embedCwd: false })`（**不调用** `buildAiVaultForkStartup`），通过 `launchAiVaultSessionAndReveal` 启动终端并移回原 tab 位置。
        - 无 `providerSessionId`（空聊天 tab 兜底）：按该 Agent 默认启动命令在工作区根目录开新终端并移回原位置，不报错。
2. **原有文件薄钩子（严格 1～5 行）**：
   - `NativeChatPaneHeader.tsx`：L123 改为 `canDirectResumeChatInTerminal(nativeChat.agent)`（1 行）。
   - `NativeChatResumeInCliButton.tsx`：身份校验改为 `resolveDirectResumeChatIdentity`，`onClick` 改为调用 `runDirectResumeChatInTerminal`（3～5 行）。
   - `SortableTabContextMenu.tsx` & `TabSessionSurfaceSwitchMenuItems.tsx`：右键菜单同步放行 `canDirectResumeChatInTerminal` 并调用 `runDirectResumeChatInTerminal`（各 2～3 行）。

### 自测命令

```bash
pnpm test src/renderer/src/components/tab-bar/session-actions/fork-chat-to-terminal-direct-resume.test.ts --maxWorkers=2
pnpm exec oxlint src/renderer/src/components/tab-bar/session-actions/fork-chat-to-terminal-direct-resume.ts src/renderer/src/components/native-chat/pane/actions/NativeChatPaneHeader.tsx src/renderer/src/components/native-chat/pane/actions/NativeChatResumeInCliButton.tsx
pnpm tc:web
```

---

## 4. Subagent C 任务卡：模块三（空控制台 Agent 立即显示「在聊天中继续」并切入原生聊天）

### 目标

控制台刚打开一个 Agent（如 AGY / Claude / Codex），尚未发任何消息、CLI 还没上报 `providerSession.id` 时：

- 终端窗格右上角立刻显示「在聊天中继续」按钮（不再等到发完第一条消息才出现）。
- 点击后，直接为该 Agent 在同位置打开一个全新的图形化原生聊天 tab（`structured-native-chat`，无 `resumeFrom`），并关闭原空终端 tab（传入 `captureRecentlyClosed: false` 避免污染 `Cmd+Shift+T` 栈）。
- 一旦该 pane 已经上报了 `providerSession.id`，自动无缝走上游原有 `runCliChatResume` 接管逻辑，不干扰已有行为。
- 兼容 iOS App：新聊天 tab 通过标准 `structured-native-chat` 流程发布，旧空终端通过标准 close 流程回收。

### 必读文件（先读这些，不要全仓乱搜）

- `src/renderer/src/components/terminal-pane/chat/TerminalPaneResumeInChatButton.tsx`（全文，70 行）
- `src/renderer/src/components/tab-bar/session-actions/cli-chat-resume-source.ts`（全文，133 行：`resolveCliChatResumeSource`）
- `src/renderer/src/components/tab-bar/session-actions/cli-chat-resume-run.ts`（L170-L275：参考 `adoptAgentSessionLaunchVerdict`、`beginStructuredAgentSessionProvisionalLaunch` 与 `afterTabId` 占位替换）
- `src/renderer/src/components/terminal-pane/controller/use-terminal-pane-chat-projection.ts`（查 `activePaneCanResumeInChat`、`contextMenuCanResumeInChat`、`handleContextMenuResumeInChat` 的计算）
- `src/shared/agent-session/view/structured-agent-cli-conversation-adoption.ts`（`adoptsCliConversations`、`CLI_CONVERSATION_ADOPTING_AGENTS`）
- `src/renderer/src/lib/agent-session/launch/routing/agent-session-launch-plan.ts`（`structuredAgentSessionLaunchFeasible`、`adoptAgentSessionLaunchVerdict`）

### 详细实现要求

1. **新建 `src/renderer/src/components/tab-bar/session-actions/fork-empty-cli-to-chat-switch.ts`**：
   - `EmptyCliToChatTarget`：`{ tabId: string; workspaceId: string; paneKey: string; agent: CliConversationRowAgent; executionHostId: ExecutionHostId }`。
   - `resolveEmptyCliToChatTarget(state, statuses, { tab, paneKey })`:
     1. 仅作空态补充：若 `resolveCliChatResumeSource` 已有值，返回 `null`（交给原有有会话接管路径）。
     2. 识别该 pane 正在运行的 Agent：读取 `state.agentStatusByPaneKey.get(paneKey)?.agent`，若尚未上报则回退读该 tab 的 `agentLaunchPane?.agent`（仅当 `paneKey` 匹配该 launch leaf 且未退出时）。
     3. 校验 `adoptsCliConversations(agent)` 且 `CLI_CONVERSATION_ADOPTING_AGENTS[agent]` 中至少有一个目标满足 `structuredAgentSessionLaunchFeasible(...)` 且宿主支持切换。
     4. 解析 `executionHostId`（同 `getKnownExecutionHostIdForWorktree` / `LOCAL_EXECUTION_HOST_ID`）。
   - `useEmptyCliToChatPending(target)`：防重复点击 pending 状态。
   - `runEmptyCliToChatSwitch(target)`:
     1. 防重入 pending 锁（`executionHostId + paneKey`）。
     2. 解析目标原生聊天 agent（`adoptingAgentOnHost(target.agent, target.workspaceId, target.executionHostId)`）。
     3. 通过 `adoptAgentSessionLaunchVerdict({ route: 'structured-native-chat', requestId: createNonSecureContextUuid(), agent, worktreeId: target.workspaceId, executionHostId: target.executionHostId })`（**不传 `resumeFrom`**）+ `beginStructuredAgentSessionProvisionalLaunch({ plan, afterTabId: target.tabId })` 在同位置打开全新原生聊天 tab。
     4. 新聊天 tab 就绪后，调用 `useAppStore.getState().closeTab(target.tabId, { reason: 'user', captureRecentlyClosed: false })` 关闭原空终端 tab（若是分屏中的单个 pane，仅关闭该 pane 或按需保留其余 pane，不误关整页其他终端）。
2. **原有文件薄钩子（严格 1～5 行）**：
   - `TerminalPaneResumeInChatButton.tsx`：当 `source` 为 `null` 时回退读取 `resolveEmptyCliToChatTarget`；按钮 `disabled` 与 `onClick` 兼容 `emptyTarget`（4～5 行）。
   - `use-terminal-pane-chat-projection.ts`：`activePaneCanResumeInChat` / `contextMenuCanResumeInChat` 在原有 `canPaneOfferResumeInNewChat` 为 `false` 时，补充 `resolveEmptyCliToChatTarget(...) !== null`；`handleContextMenuResumeInChat` 同步支持空态回退（3～5 行）。

### 自测命令

```bash
pnpm test src/renderer/src/components/tab-bar/session-actions/fork-empty-cli-to-chat-switch.test.ts --maxWorkers=2
pnpm exec oxlint src/renderer/src/components/tab-bar/session-actions/fork-empty-cli-to-chat-switch.ts src/renderer/src/components/terminal-pane/chat/TerminalPaneResumeInChatButton.tsx src/renderer/src/components/terminal-pane/controller/use-terminal-pane-chat-projection.ts
pnpm tc:web
```

---

## 5. Wave 2：主 Agent 收口联调与验收清单

待 Subagent A / B / C 全部回报完成后，主 Agent 执行：

1. **契约核查**：
   - 确认模块 2 关闭原聊天 tab 时传了 `recordClose: 'cleanup'`，不会进模块 1 的 `Cmd+Shift+T` 栈。
   - 确认模块 3 关闭空终端 tab 时传了 `captureRecentlyClosed: false`，不会进模块 1 的 `Cmd+Shift+T` 栈。
   - 确认 `git diff --stat` 中原有上游文件改动均为极薄钩子，无意外改动 `agent-resume-argv.ts` 或 `runtime-session-contracts.ts`。
2. **全量受影响检查**：
   ```bash
   pnpm check:changed --maxWorkers=2
   ```
3. **端到端实测（`ORCA_BACKGROUND_LAUNCH=1`）**：
   - 场景 1：`Cmd+Shift+T` 恢复终端 Agent（AGY / Claude / Codex）、恢复普通终端、恢复原生聊天 tab、连续关闭 >10 个验证内存上限。
   - 场景 2：AGY / Claude / Codex 聊天页点「在终端中继续」→ 原聊天页（含同会话重复 tab）关闭，同位置切入终端并复用同一会话 ID，历史不增副本；空聊天页切终端不报错。
   - 场景 3：刚打开的空控制台 Agent（未发消息）→ 右上角即刻显示「在聊天中继续」→ 点击原地切入全新原生聊天页，旧空终端关闭且不进 `Cmd+Shift+T`。
   - 场景 4：核对 iOS App / 远程 runtime 同步 tab 列表一致性，无残留幽灵 tab。
4. **更新 `_交接文档.md`**：记录本次完成情况与分支状态。
