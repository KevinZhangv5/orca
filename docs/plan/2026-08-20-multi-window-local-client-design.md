# 多窗口：第二窗口作为本地客户端接入 runtime

日期：2026-08-20
分支：`feat/multi-window-local-client`

## 目标

让 Orca 能开多个窗口，各自打开不同的 worktree。

## 现状：为什么现在只能开一个

主进程从设计上假定「有且只有一个渲染窗口」：

- `src/main/index.ts:347` 的 `mainWindow` 是模块级单例，本文件 50 处引用；`createMainWindow` 只在 1323 行调用一次
- 主进程有 **751 个** `ipcMain.handle/on`，全部全局注册；**126 处** `webContents.send`，大量直接指向 `mainWindow`
- 几个服务是 setter 语义而非 add 语义，第二个窗口会静默挤掉第一个：
  - `automations.setWebContents()`
  - `rateLimits.attach(window)`
  - `agentHookServer.setListener()`
  - `initTccPromptNotice(window)`
- `src/main/ipc/pty.ts:2112` 的注释已描述该风险：新建 BrowserWindow 会重复调用 `registerPtyHandlers`，导致监听器泄漏、事件转发两次
- 会话状态按 **host** 分区（`workspaceSessionsByHostId`，key 为 `local` / `ssh-xxx`），**不按窗口分区**。两个窗口同在 local 会抢同一份 tab 布局
- 应用菜单没有 New Window 入口（File 菜单只有 Quit，Window 菜单为系统默认 role）

## 方案对比

### 路 A：改造桌面 IPC 层支持多窗口

需要改 751 个 handler 的 sender 路由、126 处 send 的目标语义、新增窗口维度的持久化分区。数周量级。

本仓库是 fork，上游 tag 合并本就困难（见 `docs/reference/upstream-release-tag-lineage.md`）。大面积主进程改动会让后续每次合并上游都成为灾难。

**否决。**

### 路 C：多实例（每个窗口一个完整 Orca 进程）

实测本机 `/Applications/Orca.app`（macOS `phys_footprint`）：

| 进程             | 内存                    |
| ---------------- | ----------------------- |
| 主进程           | 420 MB                  |
| 渲染进程         | 1034 MB                 |
| GPU 进程         | 1053 MB（峰值 1896 MB） |
| 其余 3 个 helper | 82 MB                   |
| 合计             | ≈ 2.6 GB                |

进程间可共享的仅为 `__TEXT` 只读代码段（41–52 MB/进程），其余均为独立 dirty 内存。

每加一个窗口的增量对比：

|                                | 单进程多窗口   | 多实例           |
| ------------------------------ | -------------- | ---------------- |
| 主进程                         | 0（共享）      | +420 MB          |
| GPU 进程                       | 0（共享）      | +1.0 GB          |
| 网络/Utility helper            | 0（共享）      | +80 MB           |
| 渲染进程                       | +200 MB ~ 1 GB | +200 MB ~ 1 GB   |
| git 轮询 / 文件监听 / SSH 扫描 | 共享 1 份      | 全部翻倍         |
| **增量合计**                   | **0.2 – 1 GB** | **1.7 – 2.6 GB** |

约为单进程多窗口的 **2.5–3 倍**。

功能上更是硬伤。`src/main/runtime/runtime-metadata-ownership-watch.ts` 的注释明确指出：两个活着的 runtime 共享同一 profile 会永久来回争抢 `orca-runtime.json`。因此多实例必须分 profile，随之而来：

- 设置、worktree 列表、agent 账号与 token、主题、快捷键全部不共享
- `orca` CLI 只能连接其中一个（`orca-runtime.json` 是 CLI 唯一的运行时指针）
- agent-hooks 脚本装在 `~/.orca/agent-hooks/`（全局，不在 userData 内），多实例共用一份
- 终端不能跨实例访问

得到的不是多窗口，是两个互不认识的独立应用。**否决。**

### 路 B：第二窗口作为本地客户端接入现有 runtime（选定）

Orca 已为远程/移动端解决过客户端隔离问题，只是从未从桌面端复用：

- RPC 层已有 `clientId` / `connectionId`
- `tests/e2e/multi-client-navigation-isolation.spec.ts` 已验证多客户端各自导航到不同 worktree 互不干扰
- `src/renderer/src/web/web-preload-api.ts`（4455 行）已把整个 preload API 面在 RPC 上重新实现

关键既有能力（均已验证）：

- runtime RPC server 启动时无条件运行（`index.ts:3052`），本身即 HTTP + WebSocket 服务器
- 自带静态文件服务 `createStaticWebClientHandler`，提供 `/web-index.html`
- web client bundle 已打包进 app：`build:desktop` 包含 `build:web-from-renderer`；`getBundledWebClientRoot()`（`index.ts:1853`）已处理打包后路径
- `createPairingOffer({ scope: 'runtime' })` 直接返回可 `loadURL` 的 `webClientUrl`
- `RuntimePairingReach` 含 `'this-computer'`，本地窗口不会将端口暴露到局域网

## 架构

改动前：

```
主进程 ──直连── 主窗口
   └── runtime（HTTP + WebSocket，仅服务手机/浏览器）
```

改动后（主窗口通道完全不动）：

```
主进程 ──直连──────────── 主窗口       （不动）
   └── runtime ──WebSocket── 第二窗口   （新增，复用浏览器/手机同一条路）
                └──HTTP────→ 提供网页版文件
```

第二窗口在 runtime 眼中是普通客户端，与浏览器、手机无区别。runtime 层几乎无需改动。

新增代码集中在一个新模块，职责三项：

1. 获取（或首次创建）本地窗口专属配对身份
2. 用该身份换取网址，创建窗口并加载
3. 主窗口关闭时销毁所有第二窗口

## 关键决策

### 定位：够用就行，先量功能缺口

第二窗口的能力等于 web client 的能力。先测量缺口，再由用户决定是否补齐。本轮不补任何缺口。

### 生命周期：主窗口关闭 → 所有窗口一起关

清理路径唯一：销毁子窗口 → 断开连接 → 其余交给既有断开逻辑。泄漏风险最低。

不做「第二窗口独立存活」，那需要改 Orca 退出流程（现规则为主窗口消失即收托盘/退出），且容易漏清理。

### 配对身份：专属一条固定记录，与浏览器完全隔离

**不复用浏览器配对链接。** `revokeRuntimeAccess()`（`runtime-rpc.ts:647`）执行：删除设备记录 → 忘记该设备导航状态 → **按 token 掐断所有连接**。共用一条记录即共用一个 token，用户撤销浏览器访问会导致第二窗口当场断线且状态被清，且「重新生成链接」同样连坐。

次要原因：浏览器链接非常驻（用户主动生成才有），复用会产生前置依赖；可达范围只放宽不收窄，共用会把本地窗口挂在网络可达身份上。

**不每次申请新身份。** `getOrCreatePendingDevice` 的复用条件是「从未被连接过」（`lastSeenAt === 0`）且同 scope。每开一个窗口申请一次新身份，会翻这个公共池，抢走用户刚生成尚未打开的浏览器配对记录；`rotatePendingDevice`（「重新生成链接」）则会直接作废未连接的记录。

**做法**：本地窗口专属一条固定记录，首次开窗口时创建，之后永久复用。创建后即为「已用」状态，不进公共池。多个本地窗口共用它（等同浏览器多 tab）。

已验证 `lastSeenAt` 在认证流程中仅出现两处（`runtime-rpc.ts:955`、`1251`），均不阻止已配对设备重连。

**收益**：

- 配对记录不累积（永远一条）
- `onClientDisconnected` 仅在该身份最后一个连接断开时触发（`hasOtherConnections` 判断），设备级清理语义天然正确，无需自写引用计数

新增独立 scope 成员的目的不再是防抢（固定复用已防住），而是避免这条内部记录出现在设置的「已配对设备」列表中。

### 新窗口初始状态：空白，自行选择 worktree

不做「记住上次开的 worktree」。该特性需放宽 web client 的状态清洗逻辑（`sanitizeWebRuntimeWorkspaceSession`），该逻辑存在原因是防止拿过期终端 id 去连已重启的 host——本地窗口无此隐患，放宽是安全的，但应在可行性验证通过后单独实施。

**联动收益**：无需记住状态，session 分区可用内存版（不落盘），窗口关闭时 Chromium 自动清理存储。

## 清理与泄漏防护

泄漏本质：窗口已关闭但主进程仍持有引用。

### 连接层：既有代码已覆盖，无需新增

| 时机                                             | 自动清理内容                              |
| ------------------------------------------------ | ----------------------------------------- |
| WebSocket 断开（`handleClose`）                  | 认证 socket、通信通道（destroy）、连接 id |
| 同上（`onClose`）                                | 订阅、二进制流、语音，并中止进行中的请求  |
| 该身份最后一个连接断开（`onClientDisconnected`） | 文件授权、待处理定时器、终端布局回退      |

`onClientDisconnected` **不杀 PTY**，终端进程继续存活。

### 需自行管理的三项

1. **窗口注册表** — 需持有所有第二窗口引用以便主窗口关闭时遍历销毁；窗口关闭时必须移除条目，否则窗口对象与其渲染进程内存不释放
2. **事件监听** — 挂在窗口上的监听须解绑（`pty.ts:2112` 注释记录过重复注册导致的监听器泄漏与事件双发）
3. **存储分区** — 同时打开的窗口必须使用不同分区名才能隔离 localStorage，但分区名不可无限新造：Chromium 的 session 对象一旦创建就在 app 生命周期内常驻，窗口关闭也不回收。做法是**按槽位分配并回收**：窗口占用一个空闲槽位（`orca-window-1`、`orca-window-2`…），关闭后槽位释放，下次开窗口优先复用已释放的槽位。开关 N 次只会产生「同时开过的最大窗口数」个 session 对象，而非 N 个

### 崩溃路径

渲染进程崩溃时不一定触发 `closed` 事件（窗口对象仍在，内部进程已消失）。**正常关闭与渲染进程崩溃须走同一清理函数**，否则崩溃后注册表残留条目。

## 已知风险

### 风险 1：生成手机配对二维码会踢掉本地窗口

`ensureNetworkExposure()` → `widenWebSocketBind()` 会停止当前监听器并重新绑定到所有网卡。代码注释（`runtime-rpc.ts:1355`）明确：重绑会终止现有连接，端口复用，客户端原地重连。

本地窗口连着 loopback 时，用户生成手机二维码会导致其断线。缓解依赖 web client 自动重连，**该行为须在验证阶段实测**。

### 风险 2：功能缺口大小未知

第二窗口能力等于 web client 能力。缺口规模未测量，是本方案唯一的实质风险，也是验证阶段的首要产出。

## 需改动的上游文件（约 20 行）

| 文件                                 | 改动                      | 量     |
| ------------------------------------ | ------------------------- | ------ |
| `src/main/menu/register-app-menu.ts` | File 菜单加一项           | ~5 行  |
| `src/shared/keybindings.ts`          | 加一个 action id          | ~10 行 |
| `src/shared/runtime-types.ts`        | `DeviceScope` 加一个成员  | 1 行   |
| `src/main/index.ts`                  | 将 runtime 引用传给新模块 | ~5 行  |

其余全部落在新文件中。均为「向列表追加一项」形态，属最易自动合并的冲突类型。

## 验证计划

三个阶段。真串行依赖只有一条：代码写出来之前无法验证任何东西。

| 阶段 | 内容                                                                                                                              | 时间     | 依赖        |
| ---- | --------------------------------------------------------------------------------------------------------------------------------- | -------- | ----------- |
| A    | 写代码让第二窗口开出来。加临时调试入口，**不碰菜单与快捷键**。前提问题（runtime 是否运行、dev 模式能否找到 web 文件）在此自然暴露 | 1–1.5 天 | —           |
| B    | 跑全部验证：隔离 + 清理                                                                                                           | 0.5 天   | A           |
| C    | 功能缺口清单（静态分析：对比 web/桌面接口实现，找出缺失、空实现、抛异常项）                                                       | 0.5 天   | 可与 A 并行 |

阶段 A 如超过一天未跑通，停止并重新评估，不闷头调试。

### 验收标准

1. 反复开关第二窗口 20 次，进程数回到基线
2. 同上，`BrowserWindow.getAllWindows()` 数量回到基线
3. 同上，主进程内存回落到基线附近（允许小幅波动）
4. 手动令第二窗口崩溃，注册表不残留条目
5. 关闭所有第二窗口后，配对设备记录仍只有一条（不累积）
6. 全程用户的浏览器配对链接不受影响
7. 两个窗口各选不同 worktree、各开一个终端，互不干扰

### 功能缺口分档

- **能忍**：偏门功能，第二窗口没有无所谓
- **烦人**：常用，但可切回主窗口完成
- **要命**：缺失则第二窗口失去意义

### 探路代码处置

验证用代码**看完即删**，正式实现重写。探路代码充斥「先跑起来再说」的临时写法，保留它比重写更费事。

## 本轮不做

- 不碰菜单与快捷键（留到正式实现）
- 不做「记住上次开的 worktree」
- 不补任何功能缺口（先量，量完由用户决定）
- 不做第二窗口独立存活
- 不设窗口数量上限（YAGNI，实测有问题再加）

## 术语勘误

`src/main/ipc/pty.ts` 中的 `connectionId` 指 **SSH 连接**，非客户端连接。客户端维度的归属在 runtime 层，使用 `clientId`，属另一套机制。
