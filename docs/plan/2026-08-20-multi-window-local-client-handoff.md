# 多窗口（第二窗口 = 本地客户端）— 开发交接

日期：2026-08-20
分支：`feat/multi-window-local-client`（**代码未提交**）
状态：**可行性已验证通过，正式化未做**
相关文档：

- 设计：[`2026-08-20-multi-window-local-client-design.md`](./2026-08-20-multi-window-local-client-design.md)
- 验证 + 缺口全表：[`2026-08-20-multi-window-local-client-verification.md`](./2026-08-20-multi-window-local-client-verification.md)

---

## 0. 30 秒接手

**做的是什么**：让 Orca 开出第二个窗口，各自打开不同 worktree。

**怎么做到的**：第二个窗口**不是**第二个 Orca，是一个 `BrowserWindow` 加载**打包在 app 里的网页版 Orca**，通过 runtime 的 WebSocket 连回同一个主进程。跟手机端、浏览器端走同一条路。主进程那 751 个单窗口 IPC handler 一个都没动。

**跑起来看看**：

```bash
pnpm build:web              # 开发模式必须先跑一次，生成 out/web
pnpm dev
# 主窗口聚焦，按 ⌘⌥⇧N（临时调试键位）
```

**跑验收测试**：

```bash
pnpm run test:e2e:local-client-window            # 首次，会自己构建
SKIP_BUILD=1 pnpm run test:e2e:local-client-window  # 后续
```

---

## 1. 本轮已完成

### 新增文件

| 文件                                                   | 作用                                                  | 性质                           |
| ------------------------------------------------------ | ----------------------------------------------------- | ------------------------------ |
| `src/main/window/local-client-window.ts`               | 拿配对身份 / 开窗 / partition 槽位分配回收 / 统一清理 | 正式代码                       |
| `src/main/window/local-client-window-debug-trigger.ts` | 临时调试入口（`⌘⌥⇧N` + 两个 `globalThis` 钩子）       | **正式入口落地后整个文件删掉** |
| `tests/e2e/local-client-window-lifecycle.spec.ts`      | 7 条验收标准的 e2e，6 个用例                          | 正式代码                       |
| `config/scripts/run-local-client-window-e2e.mjs`       | e2e 运行脚本（带 `ORCA_E2E_WEB_CLIENT=1`）            | 正式代码                       |

### 改过的上游文件（共 +100 / −10 行）

| 文件                                        | 改了什么                                                                                                             |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `src/main/runtime/runtime-rpc.ts`           | 新增 `createLocalWindowPairingOffer()`；新增 `web_client_unavailable` reason；`clientKind` 映射 local-window→runtime |
| `src/main/index.ts`                         | 2 行 import + 装调试入口 + 主窗口 `closed` 时销毁全部子窗口                                                          |
| `src/shared/runtime-types.ts`               | `DeviceScope` 加 `'local-window'`                                                                                    |
| `src/renderer/src/web/web-pairing.ts`       | 新 scope 走自动保存路径 + 解析白名单                                                                                 |
| `src/shared/mobile-relay-pairing-offer.ts`  | zod enum 加成员 + relay 互斥判断                                                                                     |
| `src/main/runtime/device-registry.ts`       | `load()` 保留新 scope                                                                                                |
| `src/main/runtime/rpc/e2ee-channel.ts`      | 局部 scope 字面量改用 `DeviceScope`                                                                                  |
| `src/shared/remote-pairing-verification.ts` | status 形状校验接受新 scope                                                                                          |
| `package.json`                              | 加一条 e2e 脚本                                                                                                      |

**没碰** `register-app-menu.ts` 和 `keybindings.ts`。

### 验收结果（6 用例 45 秒全绿）

| #   | 标准                           | 结果                            |
| --- | ------------------------------ | ------------------------------- |
| 1   | 开关 20 次进程数回基线         | ✅ 4 → 4                        |
| 2   | 窗口数回基线                   | ✅ 1 → 1，partition 槽位全释放  |
| 3   | 主进程内存回落                 | ✅ RSS 319 MB → 309 MB          |
| 4   | 崩溃后注册表不残留             | ✅                              |
| 5   | 配对记录不累积                 | ✅ 20 轮后仍 1 条               |
| 6   | 浏览器配对链接不受影响         | ✅ token/scope 不变，链接仍可用 |
| 7   | 两窗口不同 worktree + 各自终端 | ✅ PTY id 无交集                |

**手机二维码风险已实测**（E2E 测不出来，见坑 4）：重绑真的发生（`127.0.0.1:6769` → `0.0.0.0:6769`），连接真的断（278 次采样中 3 次失败），**1.7 秒后自动恢复**，不需要刷新。结论：可接受的闪断。

---

## 2. 原理（新 session 必读，不看会做错判断）

第二窗口和主进程之间只有**一根 WebSocket 管子**。一件事能不能在第二窗口做，看三层：

1. 主进程会不会做这件事
2. 管子上有没有对应的**口子**（runtime RPC 方法）
3. 网页版代码有没有**去用**那个口子

任一层断了，第二窗口里就是"点了没反应"——**注意是没反应，不报错**。因为 `createWebPreloadApi()` 返回 `Partial<PreloadApi>`，外面套了一层兜底 Proxy（`web-preload-api.ts:4393` `withFallback`）：没实现的方法静默返回 `undefined` / `[]` / `false` / 空退订函数。

缺口因此分四类，修复代价天差地别：

| 类型   | 断在哪                   | 怎么修                         | 代价 |
| ------ | ------------------------ | ------------------------------ | ---- |
| **甲** | 口子有，网页版没用       | 改 `web-preload-api.ts` 几十行 | 小   |
| **乙** | 口子没有，主进程会做     | 加 RPC 方法 + 网页版调用       | 中   |
| **丙** | 网页天生做不到且无法代劳 | 基本没法修                     | —    |
| **丁** | 本来就不该在第二窗口有   | 不用修                         | —    |

**真正的成本不是技术难度，是合并债。** 这是 fork，改动落在上游文件里，以后每次合上游都可能冲突（见 `docs/reference/upstream-release-tag-lineage.md`）。所以"能不能改"技术上答案几乎都是能，真问题是"值不值得为它欠一笔合并债"。

### 一个已经埋好、但还没用上的信号

`status.get` 的响应里带 `deviceScope`（`runtime-rpc.ts` 的 `injectDeviceScope`）。本轮新增的 `'local-window'` 会被原样带给客户端。

**意味着：网页版客户端可以自己知道"我连的这个 runtime 就在我这台机器上"。** 所有"远程路径不能在本地打开"之类的限制（`local-path-open-guard.ts`）都可以据此解除，不需要新增任何协议。下面的待办 P0-2 直接依赖这个信号。

---

## 3. 已拍板的决策

### 总表：每一条缺口的处置

`旧#` = 首次汇报时用的编号，用户是按那套编号拍的板。
`类型` 见第 2 节：甲=口子现成改网页版 / 乙=要加口子 / 丙=改不了 / 丁=本来就不该有。

| 旧# | 缺口                                                         | 档       | 类型   | **做吗**    | 落到哪                                  |
| --- | ------------------------------------------------------------ | -------- | ------ | ----------- | --------------------------------------- |
| —   | 用量额度面板全空                                             | 烦人     | 乙     | ✅ **做**   | P0-1                                    |
| —   | 文件管理：Finder 显示 / 默认应用打开 / 外部编辑器 / 复制文件 | **要命** | 甲+乙  | ✅ **做**   | P0-2                                    |
| —   | 正式入口：菜单项 + `⌘⌥N` + 删临时调试入口                    | —        | —      | ✅ **做**   | P1                                      |
| —   | 系统通知 + 提示音                                            | **要命** | 甲     | ⏳ **待定** | P2                                      |
| —   | 设置不共享 + 每次开窗重置                                    | **要命** | 甲     | ⏳ **待定** | P2                                      |
| 4   | 选文件 / 选图片 / 选音频（贴附件、换项目图标）               | 烦人     | 乙     | ⏳ **待定** | P2                                      |
| 5   | 文件下载到本地                                               | 烦人     | 乙     | ⏳ **待定** | P2                                      |
| 3   | 原生菜单栏 / 托盘只作用主窗口                                | 烦人     | 乙+丙  | ❌ 不做     | 渲染层快捷键正常，够用                  |
| 6   | AI 生成 commit message / PR 描述                             | 烦人     | 甲     | ❌ 不做     | 口子现成，用户不需要                    |
| 8   | Automations 页面                                             | 烦人     | 甲+乙  | ❌ 不做     |                                         |
| 9   | Plugins 设置页与插件市场                                     | 烦人     | 甲+乙  | ❌ 不做     |                                         |
| 10  | 语音听写                                                     | 烦人     | 甲     | ❌ 不做     |                                         |
| 11  | SSH 目标增删改 / 端口转发管理                                | 烦人     | 乙     | ❌ 不做     | 已有 SSH 连接本身可用                   |
| 12  | 崩溃报告 / 诊断包 / 反馈提交                                 | 烦人     | 乙     | ❌ 不做     |                                         |
| 13  | 更新检查与安装                                               | 烦人     | 丁     | ❌ 不做     | 更新是整个 app 的事                     |
| 14  | Linux 选区剪贴板                                             | 烦人     | 乙     | ❌ 不做     |                                         |
| —   | 仪表盘弹出窗 + 终端预览                                      | 能忍     | 丁     | ❌ 不做     | 主窗口伴生窗口，主窗口里照常可用        |
| —   | Mobile Emulator 标签页                                       | 能忍     | 丁     | ❌ 不做     | 网页版本来就隐藏入口                    |
| —   | 浏览器 Grab / 选区截图 / hover 提取 / DevTools / Cookie 导入 | 能忍     | **丙** | ❌ 不做     | **真改不了**。浏览器标签页本身可用      |
| —   | Ephemeral VM                                                 | 能忍     | 乙     | ❌ 不做     |                                         |
| —   | 宠物 / 稀疏检出预设 / 工作区清理 / 磁盘占用                  | 能忍     | 乙     | ❌ 不做     |                                         |
| —   | Bitbucket 连接 / notebook Python cell / 本地端口标签         | 能忍     | 乙     | ❌ 不做     |                                         |
| —   | agentTrust 预信任                                            | 能忍     | 乙     | ❌ 不做     | 退化成 agent 自己弹信任提示，手动按一下 |
| —   | CLI 安装 / Windows 防火墙 / macOS TCC 提示                   | 能忍     | 丁     | ❌ 不做     | 一次性机器级设置                        |
| —   | 本地日志 tail / 本地 PTY spawn                               | 能忍     | 丁     | ❌ 不做     | 终端走 runtime，不受影响                |

### 工程决策（非缺口）

| 决策              | 结论                                                                  | 状态                                                                              |
| ----------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 正式快捷键        | `⌘⌥N` / `Ctrl+Alt+N`                                                  | 已定案，未实现（`⌘N`、`⌘⇧N` 被 `workspace.create` 占用，见 `keybindings.ts:267`） |
| 生命周期          | 主窗口关闭 → 所有第二窗口一起关                                       | 已实现                                                                            |
| 配对身份          | 专属 `local-window` scope，永久复用一条记录，`reach: 'this-computer'` | 已实现                                                                            |
| 窗口数量上限      | 不设                                                                  | 已定                                                                              |
| 记住上次 worktree | 不做，新窗口开出来是空白                                              | 已定（若采纳 P2 的设置半步方案会与之冲突，需重拍）                                |

---

## 4. 待办（按优先级）

### P0-1 用量额度面板（用户点名）

**现状**：`createRateLimitsApi()`（`web-preload-api.ts:3104`）返回全空 state，第二窗口看不到 Claude/Codex/Gemini 额度和限流。

**类型**：乙。主进程有 `RateLimitService`，但没开 RPC 口子。

**做法**：

1. `RateLimitService.getState()` 是同步的，现成。加一个 `rateLimits.get` RPC 方法拿快照——这一步最小，先做这个就能看到数
2. 要实时更新，再加 `rateLimits.subscribe` 流式方法。**照抄 `accounts.subscribe`**（`src/main/runtime/rpc/methods/accounts.ts:179`），那是最接近的模板：`defineStreamingMethod` + `registerSubscriptionCleanup(subscriptionId, ..., connectionId)`
3. 网页版 `createRateLimitsApi` 接上

**注意**：`rateLimits.attach(window)` 是 **setter 语义**（只认一个窗口，设计文档里点过名）。RPC 路径**不要**走 attach，直接从 service 读/订阅，绕开这个限制。

**新增 RPC 方法 = 新增协议面**，按 `docs/reference/remote-wire-compatibility.md`：新方法本身是安全的（老客户端不调），但**新增流式 opcode 需要能力协商**。先确认 `defineStreamingMethod` 是否复用已有 opcode。

---

### P0-2 文件管理：在 Finder 中显示 / 用默认应用打开（用户点名，本轮遗漏）

**这是上一版缺口清单漏掉的。** 漏的原因：扫描脚本看 `shell` 命名空间 14 个方法"都实现了"就标成完整，没看实现体是假的。

**现状**（`web-preload-api.ts:3214` `createShellApi`）：

| 方法                                                                                                     | 网页版实现                   | 后果                              |
| -------------------------------------------------------------------------------------------------------- | ---------------------------- | --------------------------------- |
| `openInFileManager`（在 Finder 中显示）                                                                  | `Promise.resolve({ok:true})` | **假成功**，什么都不做，UI 不报错 |
| `openInExternalEditor`（在外部编辑器打开）                                                               | `Promise.resolve({ok:true})` | **假成功**                        |
| `openFilePath`（用系统默认应用打开）                                                                     | `Promise.resolve(false)`     | 失败                              |
| `copyFile`                                                                                               | `Promise.resolve()`          | **假成功**，文件没复制            |
| `openPath` / `openFileUri`                                                                               | `window.open(本地路径)`      | 浏览器拒绝或开空白页              |
| `pickApplication` / `pickAttachment` / `pickImage` / `pickRepoIconImage` / `pickAudio` / `pickDirectory` | `null`                       | 选择器全失效                      |

**但实际表现不是"假成功"，是"明确报错"**——因为渲染层还有一道 guard：

`src/renderer/src/lib/local-path-open-guard.ts` 的 `isLocalPathOpenBlocked()` 只要 `activeRuntimeEnvironmentId` 有值就拦截，弹 toast "Opening remote paths in the local OS is not available."。第二窗口一定有这个值（它连的就是一个 runtime 环境），所以会在到达 `shell.*` 之前就被拦。

这道 guard 本身是**对的**（真·远程浏览器不该在本地打开远程主机的路径），对第二窗口是**误伤**。

**受影响的 UI 入口**：

- `src/renderer/src/components/right-sidebar/file-explorer-system-open.ts` — 文件浏览器右键"用默认应用打开"（**这个是 fork 自己加的**，commit `10285c13d9`，只在 `fork/feat/file-explorer-open-with-system-default` 上）
- `src/renderer/src/components/terminal-pane/terminal-file-open-routing.ts` — 终端里 Shift+点文件链接（上游 PR #3525）
- `src/renderer/src/components/sidebar/WorktreeOpenInMenu.tsx` — 工作区"打开方式"菜单
- `src/renderer/src/components/browser-pane/BrowserPane.tsx` — 浏览器下载完的文件

**做法（两步，缺一不可）**：

1. **解除误伤**：`isLocalPathOpenBlocked()` 增加一个例外——当客户端知道自己连的 runtime 就在本机时不拦。信号用 `status.get` 的 `deviceScope === 'local-window'`（见第 2 节末尾，信号已埋好）。改 `local-path-open-guard.ts`（上游文件，但改动小）
2. **接通实现**：给 `openInFileManager` / `openFilePath` / `openInExternalEditor` 加 RPC 口子，主进程执行 `shell.showItemInFolder` / `openWithSystemDefault`。因为是同一台机器，Finder 会在用户眼前打开

**主进程侧还有一道拦截要处理**：`src/main/ipc/shell.ts:54` 的 `openInFileManager` 开头有

```ts
if (hasActiveRuntime(store)) {
  return { ok: false, reason: 'remote-runtime-unsupported' }
}
```

`hasActiveRuntime` 读的是**主窗口 store** 的 `activeRuntimeEnvironmentId`。主窗口在本地用时这是 false，不挡；主窗口自己选了远程环境时会挡。新的 RPC 路径要想清楚这道判断该怎么走——建议 RPC handler 不复用这个 IPC handler，单独走一条只服务 local-window scope 的路径。

**安全边界**：这几个 RPC 只能对 `deviceScope === 'local-window'` 的连接开放。真·远程浏览器调到它 = 在服务器上弹 Finder，必须拒绝。

---

### P1 正式入口（做完就能删临时代码）

1. `src/shared/keybindings.ts` 加一个 action（约 10 行），默认绑定 `Mod+Alt+N`
2. `src/main/menu/register-app-menu.ts` 的 File 菜单加一项 "New Window"（约 5 行）。当前 File 菜单只有 Settings + Quit（`register-app-menu.ts:157`），插入位置干净。需要给 `RegisterAppMenuOptions` 加一个回调，并在 `index.ts` 的调用点传进去
3. 删掉 `src/main/window/local-client-window-debug-trigger.ts` 和 `index.ts` 里对它的调用
4. **注意**：e2e 用的是 `globalThis.__orcaOpenLocalClientWindow` / `__orcaLocalClientWindowState`，删掉调试文件前要给 e2e 换一条驱动路径（比如菜单项 `Menu.getApplicationMenu()?.getMenuItemById(...)?.click()`，或者把这两个 `globalThis` 钩子搬进 `local-client-window.ts` 并只在 e2e 下装）

---

### P2 待用户拍板

**通知（甲类，性价比很高）**

- 口子现成：`notifications.subscribe` / `getMissedSince` / `unsubscribe`（`src/main/runtime/rpc/methods/notifications.ts`）
- 抄手机端：`mobile/src/notifications/mobile-notifications.ts`
- 网页版收到后用浏览器 `Notification` API 弹出
- 还要把 `local-client-window.ts` 的 `ALLOWED_PERMISSIONS` 加上 `'notifications'`（**1 行，我们自己的文件**）
- 提示音：建议让主进程代播（同一台机器，用户一样听得到），比把音频文件送到网页省事

**设置同步**

- 半步：`local-client-window.ts` 的 partition 从 `orca-window-N` 改成 `persist:orca-window-N`（**1 行，我们自己的文件，零合并债**）。效果：设置在关窗后留住，不再每次重置；仍不与主窗口同步。**副作用**：和"新窗口开出来是空白"这条决策冲突，要重新拍板
- 整步：扩 `getRuntimeBackedStoredSettings()`（`web-preload-api.ts:3802`）的白名单。现在只拉 5 个字段（`experimentalNewWorktreeCardStyle`、`compactWorktreeCards`、`minimaxGroupId`、`minimaxUsageModels`、`prBotAuthorOverrides`）。要挑出**不该**同步的（`activeRuntimeEnvironmentId` 已经被显式删了，别再加回去）
- 自定义快捷键存在另一个 localStorage key（`KEYBINDINGS_STORAGE_KEY`），要单独做

---

## 5. 本轮踩过的坑（新 session 直接受益）

1. **不能用 `createPairingOffer()` 给本地窗口发身份。** 它走 `getOrCreatePendingDevice`，会复用"从没被连过的同 scope 记录"——用默认 scope 会**抢走用户刚生成、还没在浏览器打开的配对链接**；而且自己那条记录一旦连过，之后每开一个窗口就新建一条，无限累积。正确做法是新方法 `createLocalWindowPairingOffer()`：按 `scope === 'local-window'` 找现有记录，找不到才 `addDevice`。

2. **`device-registry.ts` 的 `load()` 会把未知 scope 降级成 `'mobile'`。** 不改那一行，新 scope 存进磁盘、重启后就变成 mobile 了，本地窗口会被当手机端限流（`MOBILE_RPC_METHOD_ALLOWLIST`）。

3. **`web-pairing.ts` 有 scope 白名单。** `parseWebPairingScope` 不认识的 scope 会被丢掉，`decideWebPairingStartup` 于是走 `show-connect` 分支——窗口开出来停在"连接"页而不是自动连上。两处都要改。

4. **E2E 环境测不出手机二维码的重绑。** `index.ts:2971` 的 `exposeNetworkByDefault: Boolean(serveOptions) || isE2E`，而 `isE2E = Boolean(process.env.ORCA_E2E_USER_DATA_DIR)` 是 e2e 隔离的必备变量，去不掉。监听器一开始就绑 `0.0.0.0`，`ensureNetworkExposure()` 直接 no-op。**要测重绑必须自己起一个进程**：隔离 HOME、不设 `ORCA_E2E_USER_DATA_DIR`、`NODE_ENV=development`、`ORCA_E2E_HEADLESS=1`，用 Playwright 的 `_electron.launch` 驱动。脚本要放在**仓库根目录**才 import 得到 `@stablyai/playwright-test`。

5. **网页版客户端的 UI 语言跟随系统 locale，不跟主窗口。** 它的设置在自己的 localStorage 里。所以 e2e 里**不要**用 `getByRole('button', { name: 'New tab' })` 这种英文可访问名——在非英文机器上必挂。这个坑对现有的 `multi-client-navigation-isolation.spec.ts` 同样存在（那个 spec 在中文机器上跑不过，是既有问题，不是本轮引入的）。改用 store 断言或 `Mod+T` 之类的快捷键。

6. **`tabsByWorktree` 里的 tab 没有 `type` 字段，`ptyId` 直接挂在 tab 上。** 写成 `tab.type === 'terminal' ? tab.ptyId : ...` 会**静默返回空数组**，看起来像"终端没创建成功"，实际是断言写错了。

7. **Chromium 的 Session 对象创建后在 app 生命周期内常驻，窗口关了也不回收。** 所以 partition 名必须**按槽位分配并回收**，不能每开一个窗口新造一个名字，否则开关 20 次攒 20 个 session。槽位释放时要 `clearStorageData()`，否则复用槽位会把上一个窗口的 localStorage（含已保存环境和恢复的标签布局）交给下一个窗口。

8. **渲染进程崩溃不触发 `closed`。** 窗口对象还活着、里面进程没了。正常关闭和 `render-process-gone` 必须走**同一个**幂等清理函数，否则崩溃后注册表和槽位残留到进程退出。

9. **内存基线要在第一次开关之后取。** 首个第二窗口要付一次性成本（Session 创建、客户端 bundle 编译缓存），拿它之前的数当基线会把一次性成本误判成泄漏。

10. **TypeScript 7 的 npm 包不再暴露 compiler API**（`require('typescript')` 只有 `version` 和 `versionMajorMinor`）。想做 AST 扫描的话，得换缩进解析或别的工具。

11. **`installPrivilegedWindowNavigationPolicy` 不适合本地窗口。** 它 `preventDefault` 所有 `will-navigate`。本地窗口需要允许同源导航，所以单独写了一份只放行 client origin 的策略。

---

## 6. 怎么判断"某个功能在第二窗口能不能用"

给下个 session 的可复用流程。别再靠猜，四步查：

1. **看接口契约**：`src/preload/api-types.ts` 的 `PreloadApi`，找到那个命名空间和方法
2. **看网页版实现**：`src/renderer/src/web/web-preload-api.ts`。注意"有实现"≠"能用"——大量方法是 `Promise.resolve(false)` / `Promise.resolve({ok:true})` / `throw`（**坑就在这，见 P0-2**）
3. **看渲染层是否已按 target 路由**：很多 `window.api.x` 只在 `target.kind === 'local'` 分支里调，非本地目标走 `callRuntimeRpc` —— 这类**根本不是缺口**。`folderWorkspaces`、`projectGroups`、`projects`、`jira` 主体都是这样
4. **看 runtime 有没有口子**：
   ```bash
   rg -o --no-filename "name: '<前缀>\.[a-zA-Z.]+'" src/main/runtime/rpc/methods/
   ```
   有口子 = 甲类（改网页版就行），没口子 = 乙类（要加口子）

还要看第 5 道：**渲染层有没有别的 guard 挡在前面**（`local-path-open-guard.ts` 就是一个，P0-2 因此差点判断错）。

---

## 7. 命令速查

```bash
# 开发跑起来
pnpm build:web && pnpm dev          # build:web 只需跑一次，除非改了网页版代码

# 验收 e2e
pnpm run test:e2e:local-client-window
SKIP_BUILD=1 pnpm run test:e2e:local-client-window -- --grep "20 open/close"

# 静态检查（提交前必跑，尤其是合过上游之后）
pnpm exec oxlint
pnpm exec tsc --noEmit -p config/tsconfig.node.json
pnpm exec tsc --noEmit -p config/tsconfig.tc.web.json
pnpm exec vitest run --config config/vitest.config.ts src/main/runtime src/shared src/renderer/src/web src/main/window

# 查 runtime 有哪些 RPC 口子
rg -o --no-filename "name: '[a-zA-Z]+\.[a-zA-Z.]+'" src/main/runtime/rpc/methods/ | sed "s/name: //;s/'//g" | sort
```

---

## 8. 一句话状态

**能用，缺提醒。** 干活主链路（终端 / worktree / Git / 文件读写 / agent）完整无缺口；缺的是通知、设置同步、以及一批本地 OS 交互（Finder、默认应用打开、文件选择器）。下一步按 P0-1（额度）→ P0-2（文件管理）→ P1（正式入口）走。
