# 移动端打开工作区触发批量启动与 Activity 误未读

2026-12-21 · 修复计划 · [现场交接](../../docs/bug-reproductions/handoff-activity-unread-burst-2026-12-21.md)

## 决策

优先修复移动端浏览工作区时批量启动已完成会话的问题。保留用户明确打开单个标签页时的恢复能力。单独验证显式恢复是否仍产生未读，再决定是否修改状态归并。两个问题独立验收。

## 11:09 对照（北京时间）

手机进入 ai-content-creator 后用户未发消息，观察到一条新增未读。daemon 在 11:09:10.105 创建两个 PTY。对照 10:23、11:24 两份 profile 备份及 last-status，两个 pane 各自的 providerSession.id 均未改变。

| 观察                 | 94eb3b98                      | 9bca5ee2                   |
| -------------------- | ----------------------------- | -------------------------- |
| 恢复记录             | live，done                    | worktree-sleep，done       |
| restoreOnTabOpenOnly | 缺失                          | 缺失                       |
| 状态起点             | 11:09:10.735                  | 保留 00:27:17.172          |
| 最终收到状态         | 11:09:11.022                  | 保留 00:27:17.428          |
| 最终状态             | done，边界，hostTurn 为 seed  | done，边界，保留旧完成轮次 |
| 已读时间             | 事前无记录，11:09:32.542 写入 | 00:27:17.165 未变          |

只有左列刷新了状态时钟并新增已读记录。右列的已读时间比状态起点早 7 ms，仍未产生同样现象。最终边界不直接生成 Activity 事件。已读记录能定位受影响的 pane，无法还原渲染层当时的历史。

- 11:17 再次批量创建 16 个 PTY，未见对应状态起点刷新。手机重连测试也未复现。
- 凌晨 15 个受影响的 pane 中，14 个原为 worktree-sleep，11 个保留了旧完成轮次。仅凭 origin、seed 或记录年龄无法区分异常。
- 实跑 paneAgentIdentity，仅提供同一份无 verdict 的保存记录，分别设置两种 origin，均恢复为边界并继承旧时钟。实跑 OSC 投影、历史归并和 buildPaneActivityEvents，新进程 idle 接边界得到零事件，done 接边界得到一个未读。现场没有首帧原文，不能认定发出过 OSC done 或命中过 boundaryLandsOnRealDone。

## 第一阶段　限制工作区批量恢复

1. 在 [workspaceWakePanes](../../src/main/runtime/session-lifecycle/projection/slept-workspace-wake.ts#L36) 选择候选时跳过 state 为 done 的记录。保持现有工作区匹配、布局归属、按需恢复及运行中会话判断。仅调整批量入口，不改全局 isWorkspaceSleepRecord，不迁移历史记录。
2. [phoneWakeReport](../../src/shared/workspace/lifecycle/workspace-sleep.ts#L94) 在无窗口时已排除 done。实际选择器第二个分支仍放行缺少按需标记且由主进程持有的 done。用凌晨备份及事后 tab 存在性近似布局归属，真实选择器返回 27 个候选，其中 25 个匹配新 PTY。回放前排除 done 后返回 0。此结果只验证选择器。
3. 检查 wakeWindowHibernatedAgents 触发的窗口恢复、已选标签页自动激活和移动端显式打开路径。仅当旁路也会批量启动 done 时，在同等范围补齐过滤。保留单 pane、用户重启、定向消息及运行中恢复。避免用全局状态过滤阻断明确打开。
4. 独立验证旧 worktree-sleep、live、quit、无 origin、显式按需标记、运行中及其他工作区混合样本。覆盖无窗口主机、桌面窗口、远程和文件夹工作区。用真实选择器验证候选集合，检查同一会话不会重复启动。

## 第二阶段　定位首次错误事件

在隔离的测试配置中使用合成数据，分别模拟保留旧边界、仅剩保存记录、存在真实完成历史。保持会话 ID 和已读时间固定，逐项改变旧状态是否在内存、是否携带 paneSleep、恢复身份是否匹配。分别运行移动端工作区激活、重连、显式打开单个标签页。单独记录真实首帧，不能用假设的 OSC done 代替复现。

- 在 retireSleepingPaneOnSpawn、recordLaunchResumeIdentity、ingestTerminalStatus、attachStatusTiming 记录旧状态是否存在、来源、边界、会话是否一致、是否 replay、状态起点和轮次是否变化。
- 在 normalizeAgentStatusEvent、resolveAgentStatusLiveEntryStateHistory、buildPaneActivityEvents 比对同一匿名 pane 的边界、历史增量、事件来自当前还是历史、未读比较结果。仅记录必要字段，不记录正文、路径、凭据或原始终端数据。
- 若恢复阶段丢失旧时钟，在身份确认且没有新轮次证据时延续已接受状态。若边界在传输或归并中丢失，在首次丢失处修正。若真实完成先于边界到达，保留历史。未复现前不改 Activity 判断，不自动写已读，不加时间窗口。

## 验收与交付

- 进入工作区或重连时，已完成的后台 pane 新增 PTY 为 0，已有未读和已读时间保持不变。运行中的恢复与现有行为一致。
- 明确打开一个已完成的 pane 只恢复目标，无输入不增加未读。真实新轮次结束产生一次未读，随后的边界保留该事件。旧未读、取消和失败结论不丢失。
- 用同一组输入在修复前后对照。第一阶段通过不能替代第二阶段验收。若显式打开仍异常，单独报告并保留复现记录。
- 实施时先检查分支与工作区，按仓库规范开分支。仅为关键状态机不变量保留必要测试。后台验证使用 ORCA_BACKGROUND_LAUNCH=1，交付前运行 pnpm check:changed --maxWorkers=2。移除临时诊断，检查暂存、未暂存及新增文件。
