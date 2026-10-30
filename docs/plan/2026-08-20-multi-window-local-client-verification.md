# 多窗口：验证结果与功能缺口清单

日期：2026-08-20
分支：`feat/multi-window-local-client`
设计文档：[`2026-08-20-multi-window-local-client-design.md`](./2026-08-20-multi-window-local-client-design.md)

---

## 一、结论

第二窗口跑通了。开窗到能看见 worktree 列表约 5 秒，7 条验收标准全部通过，设计文档里标记为"必须实测"的手机二维码风险也实测掉了。

功能缺口比预想的小得多。**干活主链路是完整的**——终端、worktree 切换、Git/GitHub/GitLab、文件读写、agent 启动，全部走 runtime RPC，没有缺口。

真正要命的只有两条，都不在"功能"上，在"状态"上：

1. **第二窗口发不出系统通知和提示音**
2. **第二窗口的设置是独立的，而且每次开窗重置为默认值**

---

## 二、验收标准实测

跑法：`pnpm run test:e2e:local-client-window`（6 个用例，45 秒，全绿）。

| #   | 标准                                    | 结果 | 证据                                                               |
| --- | --------------------------------------- | ---- | ------------------------------------------------------------------ |
| 1   | 开关 20 次，进程数回到基线              | ✅   | `app.getAppMetrics()` 前后都是 4                                   |
| 2   | 开关 20 次，窗口数回到基线              | ✅   | `BrowserWindow.getAllWindows()` 前后都是 1；partition 槽位全部释放 |
| 3   | 开关 20 次，主进程内存回落              | ✅   | RSS 319 MB → 309 MB（不升反降）                                    |
| 4   | 渲染进程崩溃后注册表不残留              | ✅   | `forcefullyCrashRenderer()` 后注册表和槽位都归零                   |
| 5   | 关掉所有第二窗口后配对记录仍只有一条    | ✅   | 20 轮后 `local-window` scope 记录数 = 1                            |
| 6   | 全程浏览器配对链接不受影响              | ✅   | token 不变、scope 不变，且链接仍能开出可用的网页客户端             |
| 7   | 两窗口不同 worktree、各开终端、互不干扰 | ✅   | 两窗口 PTY id 集合无交集；主窗口 active worktree 不动              |

内存基线取在**第一次开关之后**——首个第二窗口要付一次性成本（Chromium session 创建、客户端 bundle 编译缓存），拿它之前的数当基线会把一次性成本误判成泄漏。

### 已知风险 1：手机二维码会踢掉本地窗口 —— 已实测，是 1.7 秒闪断

E2E 套件测不了这条：E2E 跑在 `exposeNetworkByDefault` 下，监听器一开始就绑在所有网卡，`ensureNetworkExposure()` 直接 no-op，重绑根本不发生。

所以单独跑了一次真实环境（隔离 HOME、不设 `ORCA_E2E_USER_DATA_DIR`，`isE2E=false`，监听器从 loopback 起）：

```
bind before: ws://127.0.0.1:6769
local window connected before QR: true
QR offer available: true
bind after:  ws://0.0.0.0:6769          ← 重绑真的发生了
samples after QR: 278, failed: 3        ← 连接真的断了
RESULT: outage observed, recovered 1682ms after the QR call
```

结论：**断了，但 1.7 秒后自己回来了，不需要刷新、不需要用户操作。** 端口复用 + 客户端自动重连按设计工作。可以接受。

### 已知风险 2：功能缺口 —— 见下节

---

## 三、功能缺口清单

方法来源：把 `src/preload/api-types.ts` 里 `PreloadApi` 的 **811 个方法**逐个比对 `src/renderer/src/web/web-preload-api.ts` 的实现，再对每个缺失项回查渲染层调用点——**很多缺口是假的**，`window.api.x` 只在 `target.kind === 'local'` 分支里调用，非本地目标走 `callRuntimeRpc`，第二窗口自然落到 RPC 分支。

一个需要知道的机制：`createWebPreloadApi()` 返回的是 `Partial<PreloadApi>`，外面套了一层 fallback Proxy。**任何没实现的方法不会报错，会静默返回 `undefined` / `[]` / `false` / 空退订函数**。所以缺口的表现形式基本都是"点了没反应"，不是"弹错误"。

### 要命：缺了第二窗口没意义

| 缺口                               | 现象                                                                                                     | 根因                                                                                                                                                                                                                                            |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **系统通知 + 提示音完全无效**      | agent 跑完、需要输入、出错——第二窗口一律不提醒                                                           | `notifications.dispatch` 直接返回 `{delivered:false, reason:'not-supported'}`，`playSound` 返回 `{played:false}`。且第二窗口是 http 远程源，通知权限被窗口的权限策略拒了                                                                        |
| **设置独立，且每次开窗重置为默认** | 主题、字号、终端外观、语言、自定义快捷键、agent 默认参数——新窗口全是默认值；在第二窗口改了也不回流主窗口 | 网页客户端的设置存在自己的 localStorage；只有 `experimentalNewWorktreeCardStyle`、`compactWorktreeCards`、`minimax*`、`prBotAuthorOverrides` 等**极少数白名单字段**从主机 `settings.get` 拉取。叠加本轮选的内存 partition（不落盘），关窗即清空 |

第二条有两级修法，成本差很多：

- **半步**（改 1 行，本仓库内）：partition 改成 `persist:orca-window-N`。设置在同一槽位的开关之间能留住，但仍不与主窗口同步，而且要重新考虑设计文档里"新窗口开出来是空白"的决定。
- **整步**（改上游）：扩大 `getRuntimeBackedStoredSettings()` 的白名单，让外观类设置从主机拉。改动落在 `web-preload-api.ts`，属于上游文件。

### 要命（补录）：本地 OS 交互全线失效——"在 Finder 中显示"、"用默认应用打开"

**初版清单漏了这条。** 漏的原因：扫描脚本看到 `shell` 命名空间 14 个方法"都实现了"就标成完整，没检查实现体——里面 10 个是假的。

| 方法                                    | 网页版实现                   | 后果                   |
| --------------------------------------- | ---------------------------- | ---------------------- |
| `openInFileManager`（在 Finder 中显示） | `Promise.resolve({ok:true})` | **假成功**，什么都不做 |
| `openInExternalEditor`                  | `Promise.resolve({ok:true})` | **假成功**             |
| `openFilePath`（用系统默认应用打开）    | `Promise.resolve(false)`     | 失败                   |
| `copyFile`                              | `Promise.resolve()`          | **假成功**，文件没复制 |
| `openPath` / `openFileUri`              | `window.open(本地路径)`      | 浏览器拒绝或开空白页   |
| 6 个 `pick*`                            | `null`                       | 选择器全失效           |

实际表现不是"假成功"而是"明确报错"——渲染层还有一道 guard 挡在前面：`src/renderer/src/lib/local-path-open-guard.ts` 的 `isLocalPathOpenBlocked()` 只要 `activeRuntimeEnvironmentId` 有值就拦，弹 toast「Opening remote paths in the local OS is not available.」。第二窗口一定有这个值。

这道 guard 本身是对的（真·远程浏览器不该在本地打开远程主机的路径），对第二窗口是**误伤**。

**类型：甲 + 乙。** 修法两步：解除 guard 误伤（用 `deviceScope === 'local-window'` 做例外，信号已埋好），再给三个 shell 方法加 RPC 口子让主进程执行。详见交接文档 P0-2。

受影响入口：文件浏览器右键"用默认应用打开"（fork 自加，commit `10285c13d9`）、终端 Shift+点文件链接（上游 #3525）、工作区"打开方式"菜单、浏览器下载完打开。

### 烦人：常用，但可以切回主窗口做

| 缺口                                       | 说明                                                                                                                                                                                                 |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 应用菜单 / 托盘 / 菜单加速键只作用于主窗口 | `ui.on*` 共 60+ 个推送通道在网页版全是空退订函数。**注意：渲染层自己的快捷键是正常的**——实测 ⌘T 在第二窗口能新建终端。失效的只有走原生菜单栏的那部分（File/Edit/View 菜单项、⌘, 打开设置、托盘菜单） |
| 本地文件/图片/音频选择器全部返回 null      | `shell.pickAttachment/pickImage/pickAudio/pickDirectory`、`repos.pickFolder/pickFolders`。聊天贴附件、换仓库图标这类操作在第二窗口是死路。（"添加项目"的目录浏览有单独的宿主路由，不受影响）         |
| 文件下载到本地抛异常                       | `fs.downloadFile / downloadFolder / saveDownloadedFile` 等 7 个方法直接 throw                                                                                                                        |
| AI 生成 commit message / PR 描述           | `git.generateCommitMessage`、`discoverCommitMessageModels`、`generatePullRequestFields` 三个都不可用                                                                                                 |
| 用量 / 额度面板空白                        | `rateLimits` 返回全空 state，Claude/Codex/Gemini 额度和限流状态看不到                                                                                                                                |
| Automations 页面                           | `automations` 命名空间整个缺失（16 个方法）。`automation-host-client.ts` 里有一半走了 RPC，但 `AutomationsPage.tsx` 有 7 处直调 `window.api.automations.*`，这些会静默失效                           |
| Plugins 设置页与插件面板                   | `plugins` 命名空间缺失（21 个方法）。runtime 侧其实有 6 个 `plugins.*` RPC，但渲染层从不路由过去                                                                                                     |
| 语音听写 / Voice 设置                      | `speech` 命名空间缺失（17 个方法）。runtime 侧有 8 个 `speech.*` RPC，同样没路由                                                                                                                     |
| SSH 目标增删改 / 端口转发管理              | `ssh.addTarget/updateTarget/addPortForward/updatePortForward` 抛异常，`listPortForwards/listDetectedPorts` 返回空。**已有 SSH 连接本身可用**                                                         |
| Jira 少数路径                              | 绝大部分已按 target 路由到 `jira.*` RPC；`searchIssues/cancelSearchIssues/lookupIssueSummary/cancelIssueSummary` 走的是本地路径                                                                      |
| 崩溃报告 / 诊断包 / 反馈提交               | `collectBundle`、`uploadBundle`、`feedback.submit`、`copyLatestDiagnostics` 全部不可用                                                                                                               |
| 更新检查与安装                             | `updater` 桌面专属，第二窗口不显示更新状态                                                                                                                                                           |
| Linux 选区剪贴板（primary selection）      | `readSelectionClipboardText` / `writeSelectionClipboardText` 抛异常                                                                                                                                  |

### 能忍：偏门，第二窗口没有无所谓

- **仪表盘弹出窗 + 终端预览**（`dashboard` 16 个、`terminalPreview` 6 个）——本来就是主窗口的伴生窗口
- **Mobile Emulator 标签页**（`emulator.startFrameStream` 抛异常）——网页版本来就隐藏这个入口
- **浏览器面板的桌面专属能力**：Grab 模式、选区截图、hover 提取、Cookie 导入、DevTools、下载管理。浏览器标签页本身走 screencast，按现有 e2e 证据是可用的（本轮未单独实测）
- **Ephemeral VM**（12 个方法）
- **宠物 / 稀疏检出预设 / 工作区清理扫描 / 磁盘占用分析**（`pet`、`sparsePresets`、`workspaceCleanup`、`workspaceSpace`）
- **Bitbucket 连接**（3）、**notebook Python cell**（1）、**localhostWorktreeLabels**（1）
- **agentTrust 预信任**（1）——静默失效后会退化成 agent 自己在终端里弹信任提示，用户手动接受
- **CLI 安装、Windows 防火墙修复、macOS TCC 提示、本地日志 tail、本地 PTY spawn**（终端走 runtime，不受影响）

### 复查过、确认不是缺口的

`fs`（33）、`gh`（58）、`gl`（28）、`git`（37）、`worktrees`、`repos`、`pty`、`ssh` 主体、`linear`（24）、`hostedReview`（4）、`projects`、`projectGroups`、`folderWorkspaces`、`sparse` 相关的 RPC 路由——要么在 web preload 里实现了，要么渲染层按 target 路由到了 runtime。**folder workspace 场景不受影响。**

---

## 四、代码改动

新增 3 个文件，改动 9 个上游文件共 **+100 / −10 行**，全是"往列表里加一项"的形态，是最容易自动合并的冲突类型。

### 新增

| 文件                                                   | 作用                                                          |
| ------------------------------------------------------ | ------------------------------------------------------------- |
| `src/main/window/local-client-window.ts`               | 正式实现：拿身份 / 开窗口 / partition 槽位分配回收 / 统一清理 |
| `src/main/window/local-client-window-debug-trigger.ts` | **临时调试入口**，正式菜单项落地后整个文件删掉                |
| `tests/e2e/local-client-window-lifecycle.spec.ts`      | 7 条验收标准的 e2e                                            |

### 上游文件

| 文件                                        | 改了什么                                                                               | 行数     |
| ------------------------------------------- | -------------------------------------------------------------------------------------- | -------- |
| `src/main/runtime/runtime-rpc.ts`           | 新增 `createLocalWindowPairingOffer()`；新增一个 unavailable reason；`clientKind` 映射 | +73 / −1 |
| `src/main/index.ts`                         | 2 行 import + 装调试入口 + 主窗口关闭时销毁子窗口                                      | +8       |
| `src/shared/runtime-types.ts`               | `DeviceScope` 加 `'local-window'`                                                      | +5 / −1  |
| `src/renderer/src/web/web-pairing.ts`       | 新 scope 走自动保存路径                                                                | +4 / −2  |
| `src/shared/mobile-relay-pairing-offer.ts`  | zod enum 加成员 + relay 互斥                                                           | +2 / −2  |
| `src/main/runtime/device-registry.ts`       | `load()` 保留新 scope（否则会被降级成 mobile）                                         | +2 / −1  |
| `src/main/runtime/rpc/e2ee-channel.ts`      | 局部 scope 字面量改用 `DeviceScope`                                                    | +2 / −1  |
| `src/shared/remote-pairing-verification.ts` | status 形状校验接受新 scope                                                            | +2 / −1  |
| `package.json`                              | 加一条 e2e 脚本                                                                        | +1       |

**没碰** `register-app-menu.ts` 和 `keybindings.ts`。

### 几个实现要点

- **配对身份固定复用一条**。不走 `createPairingOffer()`——那条路会去抢 `getOrCreatePendingDevice` 的公共池（可能抢走用户刚生成、还没在浏览器打开的配对链接），或者在自己那条记录连过之后每开一个窗口新建一条。新方法直接按 `scope === 'local-window'` 找现有记录，找不到才 `addDevice`。
- **`reach` 固定 `'this-computer'`**。端口不会因为开第二窗口而暴露到局域网，下次启动 `resolveInitialWebSocketBindHost()` 也仍然绑 loopback。
- **新增 scope 而不是复用 `runtime`**：让这条内部记录不出现在设置的「已配对设备 / 访问授权」列表里（`mobile:listRuntimeAccessGrants` 只过 `scope === 'runtime'`，天然排除）。
- **partition 按槽位分配回收**。Chromium 的 Session 对象创建后在 app 生命周期内常驻，关窗不回收。槽位复用后开关 N 次只留"同时开过的最大窗口数"个 Session。槽位释放时清一次 storage，否则复用槽位会把上一个窗口的 localStorage（含已保存环境和恢复的标签布局）交给下一个窗口。
- **崩溃和正常关闭走同一个清理函数**。`render-process-gone` 时 BrowserWindow 对象还活着、里面进程没了，`closed` 不会自己触发。

---

## 五、下一步该问的问题

按优先级：

1. **通知要不要补？** 这是唯一一条会让人"在第二窗口干活干着干着漏掉 agent 完成"的缺口。补法有两种：让主进程代为发通知（不动上游 web 客户端），或者放开第二窗口的通知权限 + 在 web 端接上 Notification API。
2. **设置要不要同步？** 先选半步（`persist:` partition，1 行）还是整步（扩白名单，动上游）。半步能立刻解决"每次开窗重置"，解决不了"两个窗口设置不一样"。
3. **Automations / Plugins / 语音 这三块要不要路由到 RPC？** runtime 侧的方法都在，缺的只是渲染层的 target 路由。工作量中等，属于上游文件改动。
4. **正式入口**：菜单项 + 快捷键（`register-app-menu.ts` / `keybindings.ts`），落地后删掉 `local-client-window-debug-trigger.ts`。

---

## 附：临时调试入口怎么用

两种触发方式，都在 `local-client-window-debug-trigger.ts` 里：

- **手动**：主窗口聚焦时按 `⌘⌥⇧N`（Windows/Linux 是 `Ctrl+Alt+Shift+N`）
- **脚本**：主进程全局 `globalThis.__orcaOpenLocalClientWindow()`，配合 Playwright 的 `electronApp.evaluate()` 使用；另有 `globalThis.__orcaLocalClientWindowState()` 读注册表和槽位占用

开发模式下需要先跑一次 `pnpm build:web` 生成 `out/web`，否则 `getBundledWebClientRoot()` 找不到网页客户端，开窗会报 `web_client_unavailable`。
