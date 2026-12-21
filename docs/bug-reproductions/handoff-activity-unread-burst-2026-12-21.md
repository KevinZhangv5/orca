# 排查交接：左侧 Activity 未读消息成批自动刷成未读

- **日期**：2026-12-21
- **现象**：未做对话操作，左侧 Activity 列表中 `ai-ops`（`codex/ops-skill-opt-202...`）下约 15 个 Antigravity 会话在同一时间点统一变成未读（橙色铃铛 + 标题加粗），时间统一显示 `6小时`，状态均为绿色对勾（`done`）。
- **本机安装的 Orca 版本**：`1.4.214-local.1797220591245.f13f1ebc2c5e`（与当前分支 `activity-pane-events.ts` / `antigravity-events.ts` 无 diff）。

---

## 1. 未读状态的判断机制（已确认）

1. **UI 渲染**：
   - 组件：[activity-thread-row.tsx](../../src/renderer/src/components/activity/thread-list/activity-thread-row.tsx)（`ActivityThreadRow`）
   - 橙色铃铛（`FilledBellIcon`）与粗体标题由 `thread.unread` 控制；右侧时间（`6小时`）由 `thread.latestTimestamp` 控制。
2. **未读计算**：
   - 核心公式在 [activity-pane-events.ts](../../src/renderer/src/components/activity/events/activity-pane-events.ts#L89)：
     ```ts
     unread: args.acknowledgedAt < timestamp
     ```
   - `acknowledgedAt` 来自 `acknowledgedAgentsByPaneKey[paneKey] ?? 0`（持久化于 `~/Library/Application Support/orca/profiles/local-default/profile-state.db` 的 `ui` domain）。
   - `timestamp` 来自该 pane 的两处来源：
     1. `args.entry.stateHistory` 中的 `history.startedAt`（[activity-pane-events.ts:94-106](../../src/renderer/src/components/activity/events/activity-pane-events.ts#L94-L106)）
     2. 当前状态的 `args.entry.stateStartedAt`（[activity-pane-events.ts:113-124](../../src/renderer/src/components/activity/events/activity-pane-events.ts#L113-L124)）
   - **注意**：`buildPaneActivityEvents` 在第 113 行会跳过 `args.entry.sessionBoundary === true` 的当前状态，但**不会跳过已经进入 `args.entry.stateHistory` 的历史状态**。

---

## 2. 本机数据与日志取证（已确认）

检查了 `~/Library/Application Support/orca/` 下的实时库、备份库与日志：

### 2.1 `logs/daemon.log`（`2026-12-20T19:33:15Z` = 北京时间 `2026-12-21 03:33:15`）

在 `03:33:15 ~ 03:33:30` 之间，`ai-ops` 一次性批量拉起了 **25 个 PTY**（`declaredIntent: "user-resume"`）：

- `spawn-admission`: 25
- `macos-tcc-pty-spawn`: 25
- `startup-command-delivery`: 25
- `session-created`: 25

### 2.2 `agent-hooks/last-status.db`

在 `03:33:16 ~ 03:33:30` 窗口内，`ai-ops` 有 19 条记录被更新，明显分成两组：

- **A 组（15 个 pane —— 正是截图中全部变未读的那些）**：
  - `state: "done"`，`sessionBoundary: true`，`hookEventName: "TuiConversationChanged"`（或随后变为 `None`）
  - 14 个带有 `paneSleep`（休眠），`agentPresence.process.startTime = "Sun Dec 20 19:33:17 2026"`，`agentPresence.fallback: true`
  - **`stateStartedAt` 全部被刷新到了 `2026-12-21 03:33:16 ~ 03:33:29`**（距截图时间 `10:27` 约 6.9 小时 → 显示 `6小时`）
  - **关键细节**：每一条的 `receivedAt` 都比 `stateStartedAt` 晚 **`0.3s ~ 1.3s`**（例如 `stateStartedAt = 03:33:17.396`，`receivedAt = 03:33:18.180`）
  - 代表性 pane：`ceff89d0-...`（seq 1866）、`bbc5013e-...`（seq 1865）、`1b59ec1e-...`（seq 1864）、`690b7b96-...`（seq 1862）、`801fe527-...`（seq 1860）等共 15 个。

- **B 组（4 个 pane —— 同时间 `03:33:22 ~ 03:33:30` 也收到 `sb=True`，但没有变未读）**：
  - `38c4e3b7-...`、`f1bfc836-...`、`d11da409-...`、`ee9ed622-...`
  - 都没有 `paneSleep`（`sleep=False`），也没有 `agentPresence.fallback`
  - 它们的 **`stateStartedAt` 保持了原来的旧时间**（`01:51`、`12-20`、`12-19`、`12-14`），没有被刷成 `03:33`！

### 2.3 `profile-state.db` 与 `02:56` 备份库对比

- 事发前备份 `profile-state.db.backup.1797792972362-14ee755d-54d4-405b-be2e-d671e4928588.db`（`02:56`）：A 组 15 个 pane 的 `acknowledgedAgentsByPaneKey` 均为数天前的已读时间（`12-14`、`12-16`、`12-18`、`12-20`）或 `None`。
- 事发后（`10:31:37` 用户点了全部已读）：**精确只有 A 组这 15 个 pane** 的 `acknowledgedAgentsByPaneKey` 被写入 `2026-12-21 10:31:37`。B 组 4 个（包括 `ack < stateStartedAt` 的 `f1bfc836`）均未被当作未读处理。

---

## 3. 已锁定的核心疑点与推断链路

为什么 A 组 15 个 pane 在 `last-status.db` 中最终都是 `sessionBoundary: true`，却依然绕过了 `activity-pane-events.ts` 第 113 行的 `sessionBoundary === true` 过滤、以 `03:33:16 ~ 03:33:29` 为时间点全部变成未读？

**当前最强假设（与所有时间戳吻合）**：

1. `03:33:15` 批量 `user-resume` 唤醒了 `ai-ops` 下休眠的 Antigravity PTY。
2. 在 `TuiConversationChanged` 到达前 `0.3s ~ 1.3s`（`03:33:16 ~ 03:33:29`），**某个先到达的信号先产生了一条不带 `sessionBoundary: true` 的 `state: 'done'`**，导致：
   - 主进程把 `stateStartedAt` 设为 `03:33:17.xxx`；
   - 渲染进程 `agentStatusByPaneKey` 中 `existing` 变为 `{ state: 'done', sessionBoundary: undefined, stateStartedAt: 03:33:17.xxx }`。
3. 随后 `0.3s ~ 1.3s` 后，`TuiConversationChanged`（[antigravity-events.ts:57-73](../../src/shared/agent-hook-listener/providers/antigravity/antigravity-events.ts#L57-L73)）到达，返回 `{ state: 'done', prompt: '', sessionBoundary: true }`：
   - 主进程 [server-status-application.ts:161-164](../../src/main/agent-hooks/server/server-status-application.ts#L161-L164) 见前后同为 `done`，保留 `stateStartedAt = 03:33:17.xxx`，更新 `receivedAt = 03:33:18.xxx`（完美解释为什么每条记录 `receivedAt` 都比 `stateStartedAt` 晚 `0.3s ~ 1.3s`！）。
   - 渲染进程 [agent-status-live-entry-state-history.ts:16-36](../../src/shared/agent-status/lifecycle/agent-status-live-entry-state-history.ts#L16-L36) 命中 `boundaryLandsOnRealDone`，把前一条无 `sessionBoundary` 的 `done`（`startedAt: 03:33:17.xxx`）**推入了 `entry.stateHistory`**！
   - `buildPaneActivityEvents` 读到 `stateHistory` 里这条 `03:33:17` 的 `done`，对比旧的 `acknowledgedAt`（几天前），判定为 `unread: true`。

---

## 4. 新会话需要继续查清的 2 个具体问题

1. **查清“先到达的非 `sessionBoundary` 的 `done`”到底是谁发的（以及为什么只发生在 A 组、不发生在 B 组）**：
   - 重点对比 A 组（休眠唤醒 + `agentPresence.fallback: true`）与 B 组（无 `paneSleep`、无 `fallback`）：
     - 检查 [server-pane-sleep.ts](../../src/main/agent-hooks/server/server-pane-sleep.ts) 的 `retireSleepingPaneOnSpawn` 和 `settleTerminalPaneSleep`。
     - 检查 [agent-status-projector.ts](../../src/shared/program-status/agent-status-projector.ts#L159-L176)：OSC 7501 收到 `state=done` 时直接返回 `{ state: 'done', outcome: 'success' }`（无 `sessionBoundary`），即使是在 `newInvocation` 启动阶段；确认 `agy` 恢复启动时是否发了 OSC 7501 `done` 或其他 hook/title 状态。
     - 检查 [pane-agent-turn-continuity.ts](../../src/main/agent-hooks/server/pane-agent-turn-continuity.ts) 的 `resumedAcceptedTurn`：为什么只放行 `agentType === 'claude' || previous.observation?.origin === 'launch'`，对 `antigravity` 休眠唤醒后是否没有走延续分支、导致旧的 `stateStartedAt` 丢失？
2. **查清为什么凌晨 `03:33:15` 会一次性 `declaredIntent: "user-resume"` 拉起 `ai-ops` 下全部 25 个 PTY**：
   - 搜索代码中产生 `declaredIntent: 'user-resume'` 的位置，确认是切工作区触发全量恢复、还是某种定时/重连触发的批量唤醒。

---

## 5. 关键相关文件索引

- 未读判定：[src/renderer/src/components/activity/events/activity-pane-events.ts](../../src/renderer/src/components/activity/events/activity-pane-events.ts)
- 列表行渲染：[src/renderer/src/components/activity/thread-list/activity-thread-row.tsx](../../src/renderer/src/components/activity/thread-list/activity-thread-row.tsx)
- 状态历史推入（`boundaryLandsOnRealDone`）：[src/shared/agent-status/lifecycle/agent-status-live-entry-state-history.ts](../../src/shared/agent-status/lifecycle/agent-status-live-entry-state-history.ts)
- 渲染进程 live entry 构建：[src/renderer/src/store/slices/agent-status/live-status/agent-status-live-entry-builder.ts](../../src/renderer/src/store/slices/agent-status/live-status/agent-status-live-entry-builder.ts)
- 主进程时间继承：[src/main/agent-hooks/server/server-status-application.ts](../../src/main/agent-hooks/server/server-status-application.ts)
- 休眠与唤醒：[src/main/agent-hooks/server/server-pane-sleep.ts](../../src/main/agent-hooks/server/server-pane-sleep.ts)
- 唤醒延续判断：[src/main/agent-hooks/server/pane-agent-turn-continuity.ts](../../src/main/agent-hooks/server/pane-agent-turn-continuity.ts)
- Antigravity `TuiConversationChanged` 归一化：[src/shared/agent-hook-listener/providers/antigravity/antigravity-events.ts](../../src/shared/agent-hook-listener/providers/antigravity/antigravity-events.ts)
- OSC 7501 投影：[src/shared/program-status/agent-status-projector.ts](../../src/shared/program-status/agent-status-projector.ts)
