# Markdown 编辑器升级与 Obsidian/PKM 独立模块调研

> 状态：**调研阶段**（2026-12-03）  
> 目标：为 Orca 引入达到 Obsidian（Live Preview）或 Typora（WYSIWYG）水准的 Markdown 编辑、预览与可视化体验，并评估将其封装为**独立模块供其他 APP 复用**的工程可行性与工作量。

---

## 一、核心需求清单

1. **编辑与渲染手感**：接近 Obsidian（Live Preview：纯文本保真、光标移入显语法、移出即渲染）或 Typora（无缝所见即所得）。
2. **灵活的快捷键设置**：支持用户自定义/动态重映射格式化与导航快捷键。
3. **Wiki 链接支持**：完整支持 `[[doc]]`、`[[doc#heading]]`、`[[doc|alias]]`、`![[embed]]` 嵌入预览与自动补全。
4. **改名自动更新链接**：重命名文件或标题时，自动更新工作区内所有引用该文件/标题的链接。
5. **链接可视化支持**：悬停预览目标文档内容（Page Preview）、反向链接/出链面板（Backlinks）、双链关系图谱（Graph View）及断链提示。
6. **跨 APP 复用（独立模块）**：希望补齐上述能力后能作为独立包给其他 React / Electron / Web / Tauri 项目引用。

---

## 二、Orca 现有 Markdown 底座盘点

参考 `package.json`、`docs/site/content/docs/editing/markdown.mdx` 及 `src/renderer/src/components/editor/rich-markdown/`：

- **现有架构**：React 19.2 + Electron + **Tiptap 3.31.3**（`@tiptap/react` + `@tiptap/pm` + `@tiptap/markdown`）作为默认富文本编辑器 + **Monaco 0.55.1** 作为源码兜底（`Cmd-Shift-M` 切换）+ `react-markdown` 作为预览层。
- **已有能力**：Slash Menu（`/`）、Mermaid、KaTeX、Frontmatter、TOC、表格快捷键、Review 批注（划词评论，绑定源码区间）、链接悬浮气泡（`RichMarkdownLinkBubble`）、基础 `[[` 文档链接补全（`rich-markdown-doc-link.ts`）。
- **核心缺口**：
  1. 非 Live Preview：超过 300KB 或遇不兼容语法会回退纯 Monaco；AST 序列化对复杂语法存在格式微调风险。
  2. 缺少完整 WikiLink（`#heading` 锚点、`![[embed]]` 嵌入、强制保留原生 `[[...]]` 语法选项）。
  3. 缺少文件/标题改名自动更新全库链接能力。
  4. 缺少悬停文档内容预览、反向链接面板、双链关系图谱。
  5. 现有 `rich-markdown/` 与 Orca 的 IPC、Store、Worktree、Review 批注强耦合，难以直接剥离给其他 APP 使用。

---

## 三、市面上主流可嵌入 Markdown 编辑器横评

> 统计时间：2026-12-03（通过 GitHub API 核查）

| 路线 / 项目                                                                                                                                     | 底层引擎                                                              | 编辑范式                                                           | Stars / 活跃度    | 协议      | 评估结论                                                  |
| :---------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------- | :----------------------------------------------------------------- | :---------------- | :-------- | :-------------------------------------------------------- |
| **CodeMirror 6** ([codemirror/dev](https://github.com/codemirror/dev))                                                                          | CM6 + Lezer                                                           | **Obsidian 原生底座**（Live Preview，100% 源码保真，虚拟滚动不卡） | ★7.8k             | MIT       | 追求 Obsidian 手感与源码保真的首选底层                    |
| **Tiptap 3** ([ueberdosis/tiptap](https://github.com/ueberdosis/tiptap))                                                                        | ProseMirror                                                           | **Typora / Notion 风格**（真 WYSIWYG）                             | ★39.2k（活跃）    | MIT       | Orca 已深度集成；若不抽独立包且满意 WYSIWYG，继续补齐最快 |
| **Milkdown + Crepe** ([Milkdown/milkdown](https://github.com/Milkdown/milkdown))                                                                | ProseMirror + Remark                                                  | 开箱即用 Typora/Notion 混合体                                      | ★12.1k（活跃）    | MIT       | 与 Tiptap 同属 ProseMirror 底座，替换收益低、重构成本高   |
| **Vditor** ([Vanessa219/vditor](https://github.com/Vanessa219/vditor))                                                                          | 自研 DOM / Lute                                                       | 独创 IR 即时渲染 + WYSIWYG + SV                                    | ★11.5k（2026-11） | MIT       | 非 React 原生体系，深度定制与现代 React 集成较弱          |
| **MDXEditor** ([mdx-editor/editor](https://github.com/mdx-editor/editor))                                                                       | Meta Lexical ([meta/lexical](https://github.com/meta/lexical) ★24.1k) | React 原生富文本 Markdown/MDX                                      | ★3.7k（2026-11）  | MIT       | 偏 CMS/文档表单工具栏风格，沉浸感弱于 Obsidian/Typora     |
| **BlockNote** ([TypeCellOS/BlockNote](https://github.com/TypeCellOS/BlockNote)) / **Plate** ([udecode/plate](https://github.com/udecode/plate)) | ProseMirror / Slate                                                   | Notion 块编辑器                                                    | ★10.4k / ★16.7k   | MPL / MIT | Markdown 仅作导入导出格式，本地 `.md` 保真度不足          |
| **Muya** ([marktext/muya](https://github.com/marktext/muya))                                                                                    | MarkText 自研                                                         | 纯 Typora 风格                                                     | ★711              | MIT       | 社区停滞且非 React 友好，不推荐                           |
| **SiYuan 思源** ([siyuan-note/siyuan](https://github.com/siyuan-note/siyuan))                                                                   | Protyle                                                               | 块级富文本                                                         | ★47.5k（活跃）    | AGPL-3.0  | 强耦合自家块数据库，无法作为独立编辑器嵌入                |

---

## 四、三个 CodeMirror 6 重点方案源码实查（纯工程视角）

针对 `Zettlr`、`SilverBullet`、`@atomic-editor/editor` 三个 CM6 Live Preview 代表项目的真实源码审计结论：

1. **Zettlr（[source/common/modules/markdown-editor](https://github.com/Zettlr/Zettlr/tree/develop/source/common/modules/markdown-editor)，★14.0k，GPL-3.0）—— 意外的黑马**
   - **架构实况**：编辑器本体是**纯 TypeScript + CodeMirror 6 的 `MarkdownEditor` 类，不依赖 Vue**，包一层几十行 React `useRef/useEffect` 即可接入 Orca。
   - **开箱能力极全**：内置 `render-headings`、`render-emphasis`、`render-links`、`render-images`、`render-math`（KaTeX）、`render-mermaid`（Mermaid）、`render-admonitions`（Callout）、`render-tasks`、`table-editor/`、`tooltips/`（悬停提示）、`autocomplete/`（文件/标签/代码片段）、`keymaps/`（含 Vim/Emacs/自定义）、`code-folding/`、`toc-field`。
   - **剥离成本实测**：目录内共 **19 处 `ipc` 调用** + **32 处 `@common/...` 引用**（主要为翻译 `trans()`、配置项、路径解析）。将这些替换为自定义 `adapter` 接口即可完整剥离为独立包。
2. **`@atomic-editor/editor`（[kenforthewin/atomic-editor](https://github.com/kenforthewin/atomic-editor)，★163，MIT，v0.6.2）—— 零剥离成本**
   - **架构实况**：现成的 React 组件 npm 包，`peerDependencies` 明确支持 `react: "^18.0.0 || ^19.0.0"`，源码仅 12 个 TS 文件，原生暴露 `extensions` 注入点。
   - **开箱能力**：Obsidian 风格 Live Preview、WYSIWYG 表格、只读 Reading Mode、`[[target]]` / `[[target|label]]` Wiki 链接及自动补全、虚拟滚动。
   - **短板**：社区体量小、版本早期，缺少 Mermaid / KaTeX / Callout / 悬停预览，需自行补写 CM6 Widget 扩展。
3. **SilverBullet（[client/codemirror](https://github.com/silverbulletmd/silverbullet/tree/main/client/codemirror)，★6.7k，MIT）—— 耦合过重**
   - 底层同为纯 TS + CM6，Live Preview 质感极佳；但插件普遍强依赖其庞大的 `client: Client` 对象（联动 `Space` / `System` / Lua 运行时 / 自定义 Parser），整块搬运解耦成本最高，**更适合按需参考单个插件写法**。

---

## 五、直接调用 / 嵌入 Obsidian 可行性评估

1. **逆向提取 Obsidian `obsidian.asar` / `app.js` 直接调用**：**工程上不推荐（高风险、不可维护）**
   - Obsidian 前端打在单文件高度混淆的 `app.js` 中，无模块边界与类型；其 `MarkdownView` 强依赖全局 `window.app`、`vault.adapter`、`metadataCache`、`workspace` 及 Electron preload IPC。Mock 整套宿主与后续排错成本远高于直接剥离 Zettlr（且每次 Obsidian 升级混淆符号全变）。
   - 合理用法：仅在实现特定交互遇到卡点时，局部参考其算法/交互细节，不直接依赖其混淆产物。
2. **外部联动正版 Obsidian（URI / Local REST API）**：**0.5 天极速落地**
   - 通过 `obsidian://open?path=...` 或 Local REST API / Advanced URI 插件，把 Orca 工作区直接当 Obsidian Vault 联动打开。共享磁盘 `.md` 文件，白嫖全部原版能力；缺点是独立窗口（非 Orca 内嵌 Tab），且不可打包进其他 APP。

---

## 六、PKM 核心外围能力拼装方案（与编辑器解耦）

无论选哪款编辑器，以下能力均属于编辑器外围引擎，工作量基本相同（合计约 **4.5 ~ 6 天**）：

1. **改名自动更新全库链接（Rename Refactor）**
   - **方案 1（现成 LSP）**：在主进程/Daemon 侧集成 **[markdown-oxide](https://github.com/Feel-ix-343/markdown-oxide)**（★2.4k，Apache-2.0，Rust 单二进制，专为 Obsidian PKM 打造，原生支持 `[[wikilink]]` / `#heading` / `^block` / 反链 / 文件与标题全局重命名）或 **[marksman](https://github.com/artempyanykh/marksman)**（★3.4k，MIT）。
   - **方案 2（纯 TS 内存索引）**：参考 **[Foam](https://github.com/foambubble/foam)**（★17.5k），结合 Orca 已有依赖 `@parcel/watcher` 维护 `文件 <-> 出链/反链` 图谱，监听重命名批量生成替换补丁（天然适配 Orca 本地+远程 Host 及跨 APP 纯 Web 场景）。
2. **链接可视化**
   - **悬停文档预览**：CM6 `hoverTooltip`（或 Tiptap 浮窗）异步读取目标文档/对应 `#heading` 片段渲染预览。
   - **反链 / 出链 / 断链面板**：直接消费双链索引层。
   - **双链关系图谱（Graph View）**：首选 **[react-force-graph](https://github.com/vasturiano/react-force-graph)**（★3.4k，MIT，Canvas/WebGL 性能优秀），备选 **[reagraph](https://github.com/reaviz/reagraph)**（★1.1k，Apache-2.0）。
3. **灵活自定义快捷键**
   - CM6 原生通过 `Compartment` + `keymap.of(...)` 支持运行时热更新键位；接入 Orca 的 `Settings → Shortcuts` 配置中心即可。

---

## 七、五大路线纯工程工作量对比（不计协议，含跨 APP 独立包）

| 对比维度                           | 1. 剥离 Zettlr 编辑器（CM6）           | 2. 直接用 `@atomic-editor/editor`（CM6）     | 3. 剥离 SilverBullet（CM6） | 4. 改造 Orca 现有 Tiptap 3         | 5. 外部 URI 联动 Obsidian |
| :--------------------------------- | :------------------------------------- | :------------------------------------------- | :-------------------------- | :--------------------------------- | :------------------------ |
| **技术可行性**                     | ✅ 完全可行（纯 TS 类）                | ✅ 完全可行（React 19 包）                   | ⚠️ 可行但耦合极重           | ✅ 完全可行                        | ✅ 极易（非内嵌 Tab）     |
| **前置剥离 / 接入**                | 2.5 ~ 3.5 天                           | 0.5 天                                       | 5 ~ 8 天                    | 0.5 天                             | 0.5 天                    |
| **Live Preview 成熟度**            | 极高（Mermaid/KaTeX/Callout/表格全齐） | 中等（需补 Mermaid/KaTeX/Callout：1.5~2 天） | 极高                        | 非 Live Preview（WYSIWYG）         | 100% 原版 Obsidian        |
| **WikiLink + 自定义快捷键**        | 1.5 天                                 | 1.5 ~ 2.5 天                                 | 2 天                        | 3 ~ 4 天                           | 0 天                      |
| **索引/改名改链 + 悬停/反链/图谱** | 4.5 ~ 6 天                             | 4.5 ~ 6 天                                   | 4.5 ~ 6 天                  | 4.5 ~ 6 天                         | 0 天                      |
| **抽成跨 APP 独立包**              | 0.5 天（剥离完即独立）                 | 0.5 天（天生独立）                           | 1 天                        | 4 ~ 6 天（与 Orca 强耦合）         | ❌ 不可复用               |
| **总工时估算**                     | **9 ~ 11.5 天**                        | **9 ~ 12 天**                                | **13 ~ 18 天**              | **12 ~ 16.5 天**（不抽包 7~10 天） | **0.5 天**                |
| **合并 Orca 上游冲突风险**         | 极低（独立模式挂载）                   | 极低（独立模式挂载）                         | 极低                        | 高                                 | 零冲突                    |

---

## 八、推荐独立模块架构（供 Orca 及其他 APP 复用）

利用 Orca 现有的 `pnpm-workspace.yaml`（已支持 `src/packages/*`），新建零业务耦合的独立包：

```text
src/packages/markdown-studio/      # 可随时独立抽仓库 / 发 npm 包
├── editor/                        # Zettlr CM6 剥离核心 或 @atomic-editor/editor 封装 + 扩展
├── engine/                        # 纯 TS 双链索引 + 文件/标题改名批量重写引擎（或 LSP 桥）
├── components/                    # LinkHoverPreview / BacklinksPanel / LinkGraphView
└── adapter.ts                     # 仅暴露 5 个宿主回调：listFiles / readFile / applyEdits / openFile / getKeymap
```

- **在 Orca 中**：写一层薄胶水对接 Orca 文件 IPC、Tab 打开和快捷键设置，作为 Markdown 编辑模式挂载，**不破坏现有 Tiptap 编辑器与 Review 批注**。
- **在其他 APP 中**：只需重新实现 `adapter.ts` 的 5 个方法即可完整复用。

---

## 九、待拍板事项（进入下一阶段前）

1. **路线选择**：
   - 仅本机省事用 → **外部联动正版 Obsidian**（0.5 天）；
   - 真内嵌 + 跨 APP 复用 + 追求全功能成熟度 → **剥离 Zettlr `markdown-editor`**（首选，下一步先拉取其 19 处 IPC 与 32 处 `@common` 具体清单验证无硬依赖）；
   - 真内嵌 + 跨 APP 复用 + 追求极简可控代码量 → **基于 `@atomic-editor/editor`**。
2. **改名同步实现方式**：优先用纯 TS 内存双链索引（跨 Web/Tauri/远程 Host 通用），还是在桌面端集成 `markdown-oxide` Rust LSP。

---

## 十、原始参考来源

- Tiptap: https://github.com/ueberdosis/tiptap
- CodeMirror 6: https://github.com/codemirror/dev
- Zettlr (`markdown-editor`): https://github.com/Zettlr/Zettlr
- Atomic Editor (`@atomic-editor/editor`): https://github.com/kenforthewin/atomic-editor
- SilverBullet: https://github.com/silverbulletmd/silverbullet
- Milkdown: https://github.com/Milkdown/milkdown
- Vditor: https://github.com/Vanessa219/vditor
- MDXEditor: https://github.com/mdx-editor/editor
- Meta Lexical: https://github.com/meta/lexical
- BlockNote: https://github.com/TypeCellOS/BlockNote
- Plate: https://github.com/udecode/plate
- Muya: https://github.com/marktext/muya
- SiYuan: https://github.com/siyuan-note/siyuan
- markdown-oxide (Obsidian-style Markdown LSP): https://github.com/Feel-ix-343/markdown-oxide
- marksman (Markdown LSP): https://github.com/artempyanykh/marksman
- Foam (双链/工作区索引参考): https://github.com/foambubble/foam
- react-force-graph (图谱可视化): https://github.com/vasturiano/react-force-graph
- reagraph: https://github.com/reaviz/reagraph
