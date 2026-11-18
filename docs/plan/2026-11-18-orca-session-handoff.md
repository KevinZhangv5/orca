# Orca 桌面端优化交接 · 2026-11-18

继续使用分支 `feat/sidebar-activity-popout`。最近一次产品提交是 `984ae4ccd3e`。用户希望先把交互、持久化和验收方式写成可执行方案，再交给 GPT SOL 子 Agent 实施。

## 当前功能

| 提交          | 已交付行为                                                                                                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `68b25b4b7c0` | 侧栏可打开独立的活动浮窗。只有一个 Worktree 的项目可从项目行直接激活，详细布局可在项目下显示 Agent 行。                                                                              |
| `283d67c3e27` | 文件树恢复识别、展开并浏览指向工作区外的软链接目录。「设置 → 智能体」可调整已完成后台 Agent 的自动关窗期限，默认 30 天，支持 1–3650 天，0 停用。只关符合条件的标签页，保留会话历史。 |
| `984ae4ccd3e` | 活动浮窗默认 720 × 600 CSS 像素。右下角可拖动，聚焦手柄后也可用方向键微调。全部项目共用本机存储项 `orca.activityPopout.size`。小窗口会临时限制显示尺寸，放大后恢复偏好。             |

浮窗入口在 `src/renderer/src/components/sidebar/activity-popout.tsx`，缩放交互在同目录的 `use-activity-popout-resize.ts`，默认值、存储和尺寸计算在 `activity-popout-size.ts`。软链接的历史回归和访问边界见[维护说明](../agents-md-refs/workspace-symlinks.md)。两轮决策见[侧栏与浮窗方案](2026-11-18-sidebar-activity-and-single-worktree-plan.md)和[软链接与 Agent 关窗方案](2026-11-18-explorer-links-and-agent-windows.md)。

## 验证与安装包

- 4 项浮窗尺寸单测、2 项后台 Electron 浮窗 E2E 通过，覆盖双轴拖动、关闭重开、切项目、缩小后再放大和渲染器重载。另用同一隔离配置完整退出并重新启动 Electron，实测 589 × 487 得以保留。
- 综合检查的受影响单测和类型检查通过。浮窗的格式和代码质量问题修正后已分别复检通过。上一轮 Agent 清理仍有下述静态检查失败。
- 本机安装包为 `dist/orca-macos-arm64.dmg`，约 251 MiB，已通过 `hdiutil verify` 和应用签名检查。版本为 `1.4.245-local.1795006313097.283d67c3e276`。构建发生在浮窗提交前，所以版本串标的是上一提交，但包内已经核实包含本次浮窗代码。再次出包用 `pnpm run build:mac:arm64`。

## 继续优化时留意

- **单 Worktree 下点击 Agent 无反应。** 用户报告关闭旧窗口并重启后恢复。截图对应问题尚未复现，根因未确认，按用户要求暂缓。如果再次出现，应在关闭旧窗口前记录点击命中的元素及其 host、worktree、tab、pane 标识。
- **自动清理的主机归属检查。** `node config/scripts/check-focus-read-ratchet.mjs` 会报告 `src/renderer/src/lib/stale-terminal-agent-tab.ts` 调用的 `resolveTerminalCloseRoute` 可间接读取当前选中的主机。尚未确认运行时发生过误关。曾评估跳过整个当前工作区，这会使单项目用户的后台标签也失去清理，因此已撤回。后续修复需按具体标签和 PTY 的归属验证，保留对前台、置顶、草稿和主机归属不明标签的保护。
