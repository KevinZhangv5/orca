# 文件管理器可选排序 + 对话模式下的大纲跳转

日期：2026-08-18
状态：**已实现**，分支 `feat/file-explorer-sort-and-chat-outline`。实现中偏离设计的地方记在文末。

两项独立工作，共用一个分支。

---

# 一、文件管理器可选排序方式

## 现状

右侧文件管理器的排序是硬编码的单一规则：**目录优先，然后按名称自然序**
（`src/shared/file-name-sort.ts` 的 `sortDirEntries`，`Intl.Collator('en', { numeric: true })`）。

关键约束：目录列表条目 `DirEntry` 只有三个字段——

```ts
export type DirEntry = {
  name: string
  isDirectory: boolean
  isSymlink: boolean
}
```

**一个时间戳都没有。** 所以这不是改一个比较函数，而是要让底层多带回两个字段。

而「底层」有三处独立实现，代码结构几乎相同：

| 位置                                          | 场景                                 |
| --------------------------------------------- | ------------------------------------ |
| `src/main/ipc/filesystem.ts` 的 `fs:readDir`  | 本地工作区                           |
| `src/relay/fs-handler.ts` 的 `readDir`        | SSH / 远程主机（relay 进程跑在远端） |
| `src/main/runtime/orca-runtime-files.ts:1384` | remote runtime / paired web          |

三处都是 `readdir(withFileTypes) → isDirectoryEntry() → sortDirEntries()`。

## 设计

### 数据层

`DirEntry` 增加两个**可选**字段：

```ts
mtimeMs?: number
birthtimeMs?: number
```

可选是刻意的，为了远程 wire 兼容（见 `docs/reference/remote-wire-compatibility.md`）：
客户端可能连着一台尚未更新的 Orca 主机，它不会返回这两个字段。那边的时间排序会
自然退化成按名称排，不报错、不崩。

三处 readDir 各补一次 `stat`。抽一个共享模块承载「列目录 + 带时间戳」，避免三份重复。
模块放在 `src/shared/`（relay 已经从那里 import `sortDirEntries`，路径可达）。
命名按 `AGENTS.md` 的规范取具体域名词，例如 `dir-entry-listing.ts`，不要 `fs-utils` 这类。

关于 `birthtimeMs` 的可得性——先前一度低估了它：

| 平台                                               | 创建时间                         |
| -------------------------------------------------- | -------------------------------- |
| macOS (APFS / HFS+)                                | 可靠                             |
| Windows (NTFS)                                     | 可靠                             |
| Linux 内核 4.11+ 且 ext4(256B inode) / btrfs / xfs | 可靠（Node 走 `statx`）          |
| 老内核、NFS、部分 overlayfs                        | 拿不到，Node 会回落成 mtime 或 0 |

因此代码里必须处理「拿不到」的分支，但不必悲观到不做这个功能。

### 为什么不做「按需拉时间戳」

考虑过给 readDir 加一个 `withTimestamps` 开关，只在选了时间排序时才 `stat`。**否决**，理由：

- 文件树是懒加载的，一次只读一层目录，通常几十到几百个条目。本机 SSD 上一轮
  `Promise.all(stat)` 不到 10ms。
- SSH 场景下 `stat` 是在**远端主机本地**执行的（relay 进程在那边），一次 RPC 拿回全部，
  不会变成几百次网络往返。
- 加了开关，切换排序方式就得把整棵已展开的树重新拉一遍——复杂度和延迟都更差。

保留的风险点：WSL 路径下的 `stat` 可能明显偏慢。若实测有问题，再补开关，不预先设计。

### 排序发生在哪一层

**渲染层，不是数据层。** 底层三处继续按名称排（作为稳定基线），
`TreeNode` 从 `DirEntry` 带上两个时间戳字段，切换排序是一次**纯内存重排，零 IO**。

两条排序路径都要跟随设置，保持一致：

- 常规树：目录 children 的排列
- 名称过滤（搜索）结果：`file-explorer-name-filter-projection.ts` 的 `appendNameFilteredEntries`

### 排序规则

- **目录始终排在文件前面**，与 Finder / VS Code 一致（VS Code 的 `explorer.sortOrder`
  选 `modified` 时同样保持目录优先）
- 拿不到时间戳的条目沉到该组末尾，组内按名称排——保证任何情况下都是全序，不会出现
  渲染顺序抖动
- 名称比较继续走 `compareFileNames`，不改它的语义

### 状态

zustand `ui` slice 新增：

```ts
type FileExplorerSort = {
  key: 'name' | 'modified' | 'created'
  direction: 'asc' | 'desc'
}
fileExplorerSortByWorktree: Record<string, FileExplorerSort>
```

按 worktree 记，与旁边的 `showDotfilesByWorktree` 同一套模式：

- 默认值（`{ key: 'name', direction: 'asc' }`）**不写入持久化**，只存偏离默认的
- 配套 `sanitizeFileExplorerSortByWorktree()`，照 `sanitizeShowDotfilesByWorktree` 的写法
  防原型污染键和脏值

### UI

排序放进现有的「⋯」菜单（`FileExplorerToolbar.tsx`），紧邻 Show Dotfiles /
Show Git Ignored Files：

```
☑ Show Dotfiles
☑ Show Git Ignored Files
─────────────────
排序方式          （DropdownMenuRadioGroup）
  ● Name
  ○ Date Modified
  ○ Date Created
─────────────────
  ↑ Ascending / ↓ Descending   （方向切换）
─────────────────
Open in …
```

默认名称升序。从名称切到任一时间维度时，方向默认翻成降序（新的在上）——这是时间排序
的常识预期；用户手动改过方向后按用户的来。

样式与组件选择遵循 `docs/STYLEGUIDE.md`，复用 `components/ui/dropdown-menu` 的既有
primitive，不新造控件。

i18n 五种语言（en / es / ja / ko / zh）都要补词条，`verify:localization-coverage` 门禁卡着。

## 测试

- `sortDirEntries` / 新排序函数的单元测试：三种维度 × 两个方向、目录优先不变、
  缺时间戳沉底、全序稳定性
- 三处 readDir 各自返回时间戳字段的测试
- 老主机不返回时间戳时，时间排序退化成名称排序且不抛错
- store 的持久化与 sanitize
- 切换排序不触发重新读盘（mock readDir，断言调用次数不变）

---

# 二、对话模式下大纲无法跳转

## 现状与根因

大纲（`TerminalTurnOutline.tsx`）挂在 pane 头部：

- **数据**：`scanTerminalTurnMarks(terminal)` 扫 xterm 的 scrollback，筛出 `user` 类型的轮次
- **跳转**：`useTerminalTurnJump` 的 `goToLine()` → `terminal.scrollToLine(line)`

对话模式下（`experimentalNativeChat` 开启且该 leaf 切到 chat 视图），`NativeChatView`
通过 portal 挂到同一个 pane 容器，`absolute inset-0 z-10` 盖住 xterm。而头部浮层
`.pane-title-overlay-layer` 是 `z-index: 20`，所以大纲按钮浮在聊天界面之上，看得见、点得着。

于是就出现了这个现象：

- 大纲**照样能列出条目**——它扫的是底下那个看不见的终端，agent 仍在后台照常输出
- 点击**照样执行了**——滚的还是底下那个看不见的终端
- 界面自然纹丝不动

## 设计

对话模式下，大纲换一套数据源和一套动作；按钮位置、图标、交互完全不变。

|      | 控制台模式                | 对话模式           |
| ---- | ------------------------- | ------------------ |
| 数据 | 扫 xterm scrollback       | chat 的 user 消息  |
| 动作 | `terminal.scrollToLine()` | 滚动 chat 消息列表 |

**现成能力已经有了**：`NativeChatMessageList.tsx:313` 的 `scrollMessageToTop(el)`——
把某条消息对齐到滚动视口顶部，还带了「同步脱离 bottom-pin，防止流式增长把视图抢回底部」
的处理。目前只在组件内部用。

### 接线

头部浮层与聊天列表分属两个 portal，没有父子关系，需要一条通道。

新增一个按 pane key 索引的轻量注册表（例如
`src/renderer/src/components/native-chat/native-chat-outline-registry.ts`）：

- `NativeChatMessageList` 挂载时注册 `{ getUserTurns(), scrollToMessage(id) }`，卸载时注销
- `TerminalPaneHeaderOverlay` 按当前是否对话模式，决定给 `TerminalTurnOutline`
  传哪一套数据源和跳转函数

`TerminalTurnOutline` 因此需要参数化：把「怎么取条目」和「怎么跳」提成入参，
组件本身只管渲染和开合。这同时让它更好测——不必再造一个假的 xterm。

### 分页这个限制必须交代

chat 是分页加载的（`session.hasMore` / `loadEarlier`），很早以前的消息根本不在内存里。
所以对话模式下的大纲**只能列出已加载的部分**。

处理方式：`hasMore` 为真时，在大纲列表顶部放一行「加载更早的消息」，点击调 `loadEarlier`，
大纲随之变长。这与聊天窗口本身滚到顶部自动分页的行为一致，用户不会觉得割裂。

### 边界

- 大纲当前只收 `user` 类型（`OUTLINE_KINDS`），对话模式下同样只列用户消息，不列 assistant
  和工具调用——保持两种模式语义一致
- 现有的跳转落点提示 `TerminalTurnJumpIndicator`（1.5 秒自动消失的「第 n / m 轮」）
  在对话模式下不复用：聊天界面本身有清晰的消息边界，再飘一个终端风格的浮层是噪音
- 已经在对话模式却还没有任何已加载消息时，沿用现有的空态文案

## 测试

- `TerminalTurnOutline` 参数化后的渲染与点击（两种数据源各一组）
- 注册表的注册 / 注销 / 多 pane 隔离（同一 tab 分屏出两个 chat pane 不能串）
- 对话模式下点击条目触发的是消息滚动，而不是 `terminal.scrollToLine`
- `hasMore` 为真时大纲顶部出现分页入口，点击调 `loadEarlier`

---

# 实现中偏离设计的地方

## 1. 默认排序完全跳过重排

设计说「排序发生在渲染投影层」。实现时加了一条：**排序键是默认的 name-asc 时，投影层一个比较都不做**，直接沿用 `dirCache` 里的顺序。

原因不只是性能。已有的投影测试构造的 `dirCache` 顺序并不是名称序，一律重排会改变它们的预期结果 —— 而真实数据里 `readFileExplorerDirectory` 已经用同一套规则（目录优先 + `compareFileNames`）排好了，重排是纯粹多余的。跳过它同时保住了既有行为和既有测试。

## 2. 搜索结果只跟随名称排序

设计说「两条排序路径都要跟随设置」。实际做不到一半：名称过滤的行是从一个**路径字符串列表**合成的（`createSyntheticNode`），根本没有时间戳可排。

落地规则（`nameFilterSortFor`）：排序键是 `name` 时方向跟随；是时间维度时退回名称升序 —— 而不是把 `desc` 借过来变成 Z→A，那会读作莫名其妙的逆序。

## 3. 对话模式的大纲不高亮「当前所在轮次」

终端大纲用 `viewportY` 反推当前停在哪一轮并高亮它。聊天列表没有等价的「视口对应哪条消息」，硬猜会高亮错行，所以 `readChatTurnOutline` 直接返回 `activeId: null`。

## 4. 时间戳字段缺失时不写 `undefined`

`readDirEntryTimestamps` 拿不到值时**不设这个键**，而不是设成 `undefined`。差别在于结构比较：`{a: undefined}` 和 `{}` 对 `toEqual` 是两回事，wire 上也少一个无意义的键。

## 5. 组件拆成两层

原设计只提到「`TerminalTurnOutline` 参数化」。实际拆成两个文件：

- `TerminalTurnOutline.tsx` —— 只管渲染和开合，收 `read` / `onSelect` / `onLoadEarlier`
- `PaneTurnOutline.tsx` —— 决定这个 pane 该用哪个数据源

数据源适配器在 `terminal-turn-outline-sources.ts`。测试文件也随之改名 `PaneTurnOutline.test.tsx`，因为端到端断言现在挂在分发层。

## 落地文件

**功能1**：`src/shared/types.ts`（DirEntry +2 可选字段）、`src/shared/dir-entry-timestamps.ts`（新）、三处 readDir（`src/main/ipc/filesystem.ts`、`src/relay/fs-handler.ts`、`src/main/runtime/orca-runtime-files.ts`）、`src/main/runtime/rpc/methods/client-ui-schemas.ts`（wire schema parity）、`file-explorer-sort.ts`（新）、`file-explorer-types.ts`、`file-explorer-directory-listing.ts`、`useFileExplorerVisibleRowProjection.ts`、`file-explorer-name-filter-projection.ts`、`FileExplorer.tsx`、`FileExplorerToolbar.tsx`、`store/slices/ui.ts`、`store/slices/worktrees.ts`、`App.tsx`、五个 locale。

**功能2**：`native-chat-outline-registry.ts`（新）、`NativeChatMessageList.tsx`、`NativeChatView.tsx`、`TerminalTurnOutline.tsx`、`PaneTurnOutline.tsx`（新）、`terminal-turn-outline-sources.ts`（新）、`TerminalPaneHeaderOverlay.tsx`、五个 locale。
