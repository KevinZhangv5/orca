# 活动列表、活动浮窗与单 Worktree 项目实施计划

日期 2026-11-18。基线为 `merge/v1.4.245` 的 `5eb6515045c8`。执行分支为 `feat/sidebar-activity-popout`，沿用当前 Git Worktree。

## 已确认的界面和行为

| 项目             | 验收标准                                                                                                                                                                                                                                |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 活动项目标识     | 项目胶囊放在活动标题前，和标题同一行。底部继续显示 Agent 图标、分支或工作区名和活动时间。窄栏中的长标题和项目名可截断，完整文本仍可读取。                                                                                               |
| 活动悬浮详情     | 工作区摘要一行，含项目、工作区名、复制路径和跳转。分支、主机和路径详情仍可查阅。移除这张活动悬浮卡的实时端口段。                                                                                                                        |
| 单 Worktree 项目 | 按项目分组时，只有一个 Worktree 的项目标题直接激活该 Worktree。详细卡片启用「智能体活动」时，Agent 行直接接在项目名下，并可单独打开对应 Tab。紧凑卡片只显示可激活的项目名。当前高亮随工作区切换，组和多 Worktree 的项目继续展开或折叠。 |
| 查看活动浮窗     | 左侧铃铛旁提供独立入口。浮窗采用已确认预览的主窗口内非模态布局，可在左侧继续显示项目时打开。内容、分组、筛选、已读状态、行操作和悬浮详情与左侧常驻的「查看活动」一致。                                                                  |
| 活动浮窗快捷键   | 通过 Orca「快捷键」设置配置，走现有冲突检查和平台映射。沿用工作区看板与 Agent 仪表盘的默认未绑定惯例。                                                                                                                                  |
| 文件资源管理器   | 保留「名称（文件夹优先）」为原默认，增加「名称（文件和文件夹混排）」。同一目录内使用自然名称顺序，支持升序、降序、名称筛选，并按工作区恢复所选排序。                                                                                    |

已确认的本地参考图位于仓库 `.cache/fixtures/`。标题胶囊取 `sidebar__sidebar-layout-comparison--activityLabels.light.png` 的 C，单 Worktree 看 `sidebar__solo-project-detailed-preview--agentRows.light.png`，浮窗看 `sidebar__sidebar-activity-layout-preview--activityWindow.light.png`。预览为本机示例数据，真实行为以本计划和现有活动侧栏为准。

项目排序调查的结论是「最近的」按可见 Worktree 的最新活动给项目排序，项目组节点仍按组顺序布局。这个结论供背景核对。本轮排序交付项是上表的右侧文件资源管理器。

## 1. 核对当前工作区

- 先读 [AGENTS.md](../../AGENTS.md)、[设计规范](../STYLEGUIDE.md)、[跨平台支持](../agents-md-refs/cross-platform-support.md)、[组件截图](../agents-md-refs/component-fixtures.md) 和 [E2E 规范](../../tests/e2e/AGENTS.md)。执行 `git status --short --branch`，保留已有的未提交改动和暂存状态。
- 文件混排、悬浮卡压缩和底部项目胶囊已有工作区改动。核对 `components/right-sidebar/file-explorer-sort*.ts`、`FileExplorerToolbar.tsx`、名称筛选投影、`components/activity/activity-thread-{controls,row,hover-card,hover-card-summary}.tsx`、`components/ui/badge.tsx` 及对应测试。保留排序与详情改动，将底部胶囊移动到标题行。
- `src/renderer/src/i18n/` 的同一文件也有其他任务的修改。活动和文件资源管理器只接手自己的键和 diff。与此计划无关的移动端、原生聊天、Tab、终端和运行时文件留给原有工作。审查或提交时按路径和 hunk 核对，避免 `git add -A`、整体格式化以及覆盖共享工作区的改动。

## 2. 统一两处活动列表

1. 在 `activity-thread-row.tsx` 复用 `EventRepoBadge` 的项目样式，将其移到标题按钮内或与标题同一个可访问的激活区域。保留状态图标、标题按钮语义、固定行高和项目缺失时的显示。限制胶囊占比，为标题留位置，并检查预览、右键、清除、已读及时间操作。
2. 保留活动专用悬浮卡的单行工作区摘要和复制、跳转操作。确认实时端口仍属于工作区本身的现有展示功能。
3. 从 `SidebarAgentsList.tsx` 复用列表和交互入口。沿用 `useAgentPaneThreads`、`ActivityThreadListPane`、`ActivityThreadOptionsMenu` 与 `useActivityThreadActionBindings`。在共同父级共享读取筛选、分组、搜索等会影响结果的状态。两处可以有各自的滚动位置和焦点。避免双重拉取、重复确认已读事件，以及重复注册筛选快捷键。模拟侧栏活动和浮窗同时可见的情况。
4. 在 `SidebarHeader.tsx` 的铃铛旁增加浮窗入口，按预览使用窗口图标、可访问名称和工具提示。浮窗挂在主窗口壳层，走 shadcn `Popover` 或已有非模态浮层适配，避免受侧栏裁切。入口、关闭按钮、Esc 和点击外部都能完成对应打开或关闭。关闭时归还合理的焦点。快捷键也能在侧栏收起时打开浮窗。打开和关闭浮窗不切换左侧选中的页面。
5. 给活动浮窗设置独立的可配置命令，例如 `activity.togglePopout`。参照 `dashboard.toggle` 的 `src/shared/keybindings/`、`window-shortcut-policy.ts`、主窗口和浏览器嵌入分发，以及 `useIpcEvents` 的现有命令注册。实际改动沿最小的现有路由走，处理 macOS、Linux、Windows、终端与浏览器内的按键冲突。设置页和入口文案走 i18n。

## 3. 让单 Worktree 的项目标题接替激活入口

1. 检查 `src/shared/sidebar-list/` 的项目段、工作区 occurrence 和宿主限定身份，以及桌面渲染的 `worktree-list/rows/SectionHeader.tsx` 和 `item-row.tsx`。优先在桌面展示层复用已有行数据。在项目和主机正确归属下判断确实只有一个 Worktree，不能因为筛选、折叠、置顶移动或暂时未扫描到其他项就把多 Worktree 项目当作单项。保留导入/创建占位及权限状态的正常入口。
2. 使用 `activateWorktreeFromSidebar` 和现有即时激活、选中及导航规则。确保点击、Enter、Space、已选中和返回导航都走唯一的目标。保留稳定键、虚拟列表滚动锚点、宿主限定定位和可访问关系。项目标题上的现有菜单和拖拽要有自己的事件边界。
3. 在折叠 `master` 身份行后，按 `getWorktreeCardDetails()` 与 `inlineAgents` 的规则挂载同一个 Worktree 的 `WorktreeCardAgents`。详细卡片的完整/紧凑 Agent 布局、Agent Tab 打开和未读处理继续使用已有逻辑。紧凑卡片或关闭「智能体活动」时，项目标题仍可单独激活工作区。
4. 覆盖项目组折叠、从一个 Worktree 变为两个、无工作区、置顶、混合主机同名项目、远程 Git 工作区以及文件夹工作区。考虑移动端同等行为和旧客户端兼容，避免因桌面行合并改变共享 RPC 或移动端行语义。

## 4. 验证和交付

- 文件排序先前的 64 项定向测试和 2 项 Electron E2E 已通过。新一轮重新跑受影响的活动、工作区行、键位和文件排序测试，重点覆盖排序持久化、双面板一致性、单项点击与键盘、详细与紧凑设置下的 Agent 渲染。补用例时优先扩展已有回归套件。
- UI 验证使用 `ORCA_BACKGROUND_LAUNCH=1`，按仓库约定用 `$electron` 与 Playwright CDP 检查隐藏的真实渲染器。纯展示优先用 `pnpm fixtures:shot`。验收较窄的左栏、浅深色主题、左栏收起时的快捷键，以及切换到最近使用的远程工作区。真实桌面不抢焦点或显示测试窗口，原生焦点测试留给隔离显示或 CI。
- 交接前执行 `ORCA_BACKGROUND_LAUNCH=1 pnpm check:changed --maxWorkers=2` 和 `git diff --check`。此前全量检查报告过基线三个文件资源管理器系统打开测试的格式和类型断言问题。重跑后区分可归因于本任务的失败与基线或共享工作区已有项，可辅以 `pnpm check:changed --base=5eb6515045c8 --maxWorkers=2` 以及明确路径的验证。记录实际命令和结果。
- 构建验证用项目脚本。若交付需要本机安装包，先确认同一 Worktree 的打包范围及现有 `dist/` 产物。`pnpm run build:mac:arm64` 会清理旧 DMG 和 blockmap，需先保全仍需的产物。用完整构建产出 `dist/orca-macos-arm64.dmg`，仅当本次源码的完整构建产物已经存在才用 `--package-only`。按 [macOS 本地签名规范](../reference/macos-local-codesigning.md) 保持现有本地自签证书、嵌套 helper 签名及脚本生成的版本身份。此交接交付开发分支和验证结果，安装属于另行安排的动作。
- 报告实现、验收结果及仍需处理的失败。交付范围以本分支为准，外部推送、合并和发布由用户另行授权。

## 5. 放大活动浮窗并记住尺寸

1. 将首次打开的目标尺寸从 416 × 384 调为 720 × 600 CSS 像素。沿用铃铛旁的入口、非模态面板和快捷键，侧栏收起时也可打开。
2. 在右下角提供可聚焦的缩放手柄，拖动可同时调整宽高，键盘方向键可单独调整一轴。正常窗口的最小尺寸取 320 × 240，主窗口空间不足时优先保证标题、关闭按钮和手柄可见。
3. 用户完成调整时，将宽高作为一组本机 UI 偏好保存。各项目、文件夹和远程工作区共用，重新启动后继续读取。旧版本没有记录或记录损坏时使用默认尺寸。
4. 窗口空间变化只影响眼下的显示尺寸。已保存较大尺寸时，在较小窗口只改宽度应保留原来的高度，反之亦然。
5. 用后台 Electron 检查首次打开、双向拖动、关闭重开、渲染器重载，以及缩小再放大主窗口。复测原有快捷键和筛选。
