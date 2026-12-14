# 文件链接分屏打开设置（默认不分屏）实施计划

日期：2026-12-03
当前基线分支：`merge/v1.4.269`（暂未切分支，开工时按下方第 0 步新建特性分支）

## 已确认的需求与决策

| 决策项             | 拍板结果                                                                                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 作用范围           | **所有文件链接**（不只是 `.md`，包括在终端 Terminal、原生对话 Native Chat 中点击的任意代码/文档文件链接）。                                                  |
| 新增设置项         | `GlobalSettings.editorOpenLinksInSplit?: boolean`（UI 位于「设置 → 编辑器」）。                                                                              |
| 默认值             | **`false`（默认不分屏打开）**；旧配置缺失该字段（`undefined`）时一律按 `false` 处理，严禁默认开启分屏。                                                      |
| 关闭时行为（默认） | 单分栏下点击文件链接**不自动新建右侧分屏**，直接在当前分栏以新标签页打开；若用户已手动拆了多个分栏，仍可按现有邻近规则复用旁边的编辑器分栏，不额外新增分屏。 |
| 开启时行为         | 保持上游原有逻辑：单分栏下点击文件链接自动向右分屏（`splitDirection: 'right'`）。                                                                            |
| 分支策略           | **新建独立特性分支开发**（例如 `feat/file-link-split-setting`）；切新分支前先询问用户如何处理旧分支上的未提交改动。                                          |

---

## 0. 开工前分支检查（必做）

1. 执行 `git status --short --branch` 检查当前分支（当前为 `merge/v1.4.269`，存在未提交改动）。
2. 按 `AGENTS.md` 规范：**新开分支前，先向用户确认旧分支未提交改动是否要先提交**，处理完毕后再从目标基线切出新分支（如 `git switch -c feat/file-link-split-setting`）。

## 1. 全局设置定义与持久化归一化

1. `src/shared/settings/global-settings-types.ts`
   - 在 `GlobalSettings` 中新增字段：
     ```ts
     /** Open terminal/chat file links in a right split when only one pane is open; absent/false opens in the current pane. */
     editorOpenLinksInSplit?: boolean
     ```
2. `src/shared/settings/default-global-settings.ts`
   - 在默认设置对象中设置 `editorOpenLinksInSplit: false`。
3. `src/main/persistence/applying-settings/settings-update.ts`
   - 在 `updateSettings` 边界做布尔归一化：
     ```ts
     if ('editorOpenLinksInSplit' in updates) {
       sanitizedUpdates.editorOpenLinksInSplit = updates.editorOpenLinksInSplit === true
     }
     ```

## 2. 编辑器链接打开落点改造

1. `src/renderer/src/store/slices/editor/opening/open-file-apply.ts`
   - 调用 `resolveEditorLinkOpenPlacement` 时传入当前设置开关：`s.settings?.editorOpenLinksInSplit === true`。
2. `src/renderer/src/store/slices/editor/tabs/editor-open-target-group.ts`
   - 为 `resolveEditorLinkOpenPlacement` 增加参数 `openInSplit = false`：
     - 当 `groupId === source.groupId` 且当前分栏尚未打开同一目标文件视图时：
       - 若 `openInSplit === false`：跳过 `resolveLinkOpenSidePlacement` 的新建分屏分支，直接返回 `{ kind: 'group', groupId: source.groupId }`（在当前分栏新建标签页）。
       - 若 `openInSplit === true`：继续调用 `resolveLinkOpenSidePlacement`，保持单栏向右自动分屏行为。
   - 保持显式 `intent.targetGroupId`（菜单指定在原分栏打开）及多栏邻近编辑器复用逻辑不变。

## 3. 终端文件链接操作菜单联动

1. `src/renderer/src/components/terminal-pane/links/files/terminal-file-link-actions.ts`（配合 `src/renderer/src/lib/links/placement/link-open-intent.ts`）
   - 检查次要操作「在新标签页中打开（`Open in new tab` / `openInSourceGroupSurface: 'internal'`）」的可见条件：
     - 当 `editorOpenLinksInSplit !== true` 且当前只有 1 个分栏时，主按钮「打开文件（`Open file`）」本身就会在当前分栏打开新标签页，此时隐藏冗余的「在新标签页中打开」菜单项。
     - 当 `editorOpenLinksInSplit === true`（单栏会分屏），或当前已有多个分栏且主按钮会跳去相邻分栏时，继续显示「在新标签页中打开」供用户强制留在当前分栏。

## 4. 设置页 UI、搜索索引与国际化文案

1. `src/renderer/src/components/settings/general/general-setting-anchors.ts`
   - `GENERAL_SETTING_ANCHORS` 新增 `fileLinkSplit: 'general-editor-file-link-split'`，并在 `GENERAL_SETTING_OWNERS` 映射到 `'editor'`。
2. `src/renderer/src/components/settings/editor/GeneralEditorSettingsSection.tsx`
   - 在编辑器设置分组中添加 `SearchableSetting` + `SettingsSwitchRow`：
     - 标题：`分屏打开文件链接` / `Open file links in split pane`
     - 说明：`从终端或对话点击文件链接时，在单栏布局下自动向右分屏打开；关闭则在当前分栏以新标签页打开。` / `When clicking a file link from a terminal or chat in a single-pane layout, open it in a split pane to the right instead of a new tab in the current pane.`
     - 绑定：`checked={settings.editorOpenLinksInSplit === true}`，`onChange={() => updateSettings({ editorOpenLinksInSplit: settings.editorOpenLinksInSplit !== true })}`。
3. `src/renderer/src/components/settings/editor/general-editor-search.ts`
   - 注册 `GENERAL_SETTING_ANCHORS.fileLinkSplit` 搜索描述符，包含关键词 `split`、`pane`、`link`、`file link`、`markdown`。
4. `src/renderer/src/i18n/locales/en.json` 与 `src/renderer/src/i18n/locales/zh.json`
   - 补齐上述标题、描述与搜索词键（注意不要覆盖工作区里可能存在的其他未提交 i18n 改动）。

## 5. 测试与门禁验收

1. 在 `src/renderer/src/store/slices/editor/tabs/` 下补充聚焦单元测试（遵循 `docs/agents-md-refs/test-antipatterns.md`：只测拥有行为的单层，期望值硬编码）：
   - 单栏 + `openInSplit` 默认 `false` → 返回 `{ kind: 'group', groupId: sourceGroupId }`，不产生 `split`。
   - 单栏 + `openInSplit: true` → 返回向右 `split`。
   - 已手动双栏（左终端、右编辑器）+ `openInSplit: false` → 复用右侧编辑器分栏。
2. 运行定向单测：`pnpm test src/renderer/src/store/slices/editor/tabs/<test-file>.test.ts --maxWorkers=2`。
3. 交接前执行门禁：`ORCA_BACKGROUND_LAUNCH=1 pnpm check:changed --maxWorkers=2` 与 `git diff --check`。
4. 如需打本机安装包，执行 `pnpm run build:mac:arm64`（遵循 `docs/reference/macos-local-codesigning.md`）。
