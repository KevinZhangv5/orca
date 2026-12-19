# 开发规范

## 项目背景

本项目是从上游派生、长期独立维护的私有仓库，不会向上游提交代码，但需要频繁合并上游更新。上游代码变化很快，在设计方案、编写代码和重构时，都要在保证功能正确性、稳定性和可维护性的前提下，尽可能降低合并冲突和后续维护成本。

## 开发流程

1. 每轮新功能开发使用一个新分支，不另建工作树。同一轮可以开发多个功能，无需为每个功能单独创建分支。
2. 新建分支前，先检查当前分支和未提交的改动，询问用户是否需要提交当前改动。不得擅自提交或丢弃改动。
3. 构建前先查看已有构建命令、项目文档、交接记录和历史经验，优先复用已经验证过的方式，避免重复踩坑和不必要的构建。

## 代码设计与上游兼容

4. 严格遵循开闭原则，对扩展开放，对修改关闭。按以下优先级选择实现方案：
   - 复用已有能力、配置和扩展机制。
   - 新增独立文件，通过已有扩展点接入。
   - 新增独立文件，在原文件中增加少量调用。
   - 对原文件做局部、必要的业务修改。
   - 确有必要时才大范围修改或重构上游代码，大量重构前必须着重提醒用户，重构部分获得允许才才能确认方案！！
5. 本项目独有的功能，优先放在以 `fork-` 为前缀的独立文件或单独的目录中。同一功能的业务逻辑尽量集中管理，方便后续识别、维护、迁移、删除和解决合并冲突。
6. 新增功能即使只调用一次，也优先在独立文件中封装成方法、自定义钩子或组件。除必要的导入和类型声明外，原文件的每个接入点尽量只增加或替换一行调用。将新增的业务判断、参数组装、数据转换、状态管理和执行流程放在封装内部，避免在原有流程中内联多行实现。
7. 同一功能有按钮、右键菜单、快捷键、命令面板等多个入口时，优先共用业务判断和执行方法，保留各入口必要的展示和交互差异，避免重复实现。
8. 优先复用上游已有的业务逻辑和基础设施，避免大段复制上游代码后自行维护，也避免重复实现已有功能，让本项目的独有功能尽量持续受益于上游的更新和修复。

## 修改范围

9. 只修改当前任务涉及的必要代码。禁止顺手进行无关重构、重命名变量、调整注释、重排导入语句或修复无关问题。发现无关问题可以单独告知用户。
10. 不要仅为格式化而修改已有代码。避免因少量功能修改导致整个函数、代码块、文件或文档表格发生大范围缩进和格式变化。检查并消除格式化工具在本次任务中产生的无关改动。
11. 避免过度设计。不要为了减少几行改动而引入复杂的抽象层、不必要的依赖、过多的零散文件或难以理解的调用链。简单且独立的局部修改可以直接在原文件中完成。

## 开发完成后的自检

12. 开发完成后，必须主动审查本次改动，包括新增文件、已暂存和未暂存的修改。在项目规定的常规检查之外，重点检查以下事项：
    - 是否存在可以迁移到独立文件的新增业务逻辑。
    - 原有流程中新增的多行实现，能否封装成一个方法，让原位置只保留一行调用。
    - 是否存在可以抽取的重复方法、判断和执行流程。
    - 是否存在无关的格式化、缩进、重命名等修改。
    - 是否可以进一步缩小上游文件的修改范围、减少接入点。
    - 是否充分复用了已有能力。
    - 是否存在过度抽象和不必要的复杂度。

# Useful Commands

- **Before handoff**: `pnpm check:changed --maxWorkers=2` (format, lint, typecheck, affected tests, ratchets; cached when nothing changed)
- **Typecheck**: `pnpm tc` (or `tc:node` / `tc:cli` / `tc:web`)
- **Test**: `pnpm test [path/to/file.test.ts]`; affected only: `pnpm test:changed [path] --maxWorkers=2` ([details](.github/CONTRIBUTING.md#targeting-local-tests))
- **Lint**: `oxlint`; format: `pnpm format`
- **清理构建产物**：结束相关 worktree 里的构建、开发服务和测试后，运行 `pnpm clean:build --apply`，清理所有本地 Git worktree 中可重建的打包、编译产物及构建缓存。用 `pnpm clean:build` 预览。保留源码、未提交改动、已安装依赖和跨版本测试缓存。脚本位于 `config/scripts/clean-build-artifacts.mjs`。

# Never steal focus

- Run tests and agent-launched apps with `ORCA_BACKGROUND_LAUNCH=1`. Never show, focus or activate windows on the user's desktop; use CDP screenshots of hidden renderers.

# Checks

- Gate: `pnpm check:changed` runs format, lint, typecheck and the tests your change affects. Run it once when done. Never `--no-verify`.
- **While iterating**: run only what you touched: `pnpm test <file.test.ts> --maxWorkers=2`, `pnpm tc:node|tc:web|tc:cli`, `pnpm exec oxlint <files>`, `pnpm exec oxfmt --write <files>`. Transitive tests and the full suite are CI's job ([details](.github/CONTRIBUTING.md#targeting-local-tests)).
- **Never run raw `tsc`** (`tsc`, `npx tsc`, `node_modules/.bin/tsc`, `pnpm exec tsc`). Use `pnpm tc:node|tc:web|tc:cli` (or `node config/scripts/typecheck/project-execution/run-typecheck-projects-in-parallel.mjs --project=...` when avoiding `pnpm`), which runs `tsrs` locally and falls back to `bun`.

# Repo Rules

- **Tests are the exception.** Prove a change by running it (app via CDP screenshot, CLI, script), not by committing a test. Commit one only for logic where a silent regression is costly: parsers/codecs/round-trips, security boundaries (escaping, path traversal, auth, crypto), persistence/migrations/data loss, concurrency or state-machine invariants, cross-platform paths. It must call real code with minimal mocks, hardcode its expectations, and fail if the fix is reverted; prefer one invariant over many examples. Never test UI behavior ("button does X"), wiring/IPC glue, mock calls, copy, constants, or timing. Critical user flows belong in the golden E2E journeys (`tests/e2e/golden-journeys`), not unit tests. Delete low-value tests you touch instead of updating them. Perf contracts: `*.performance.test.*` only ([rules](./docs/agents-md-refs/test-antipatterns.md#perf-contracts)); more in [anti-patterns](./docs/agents-md-refs/test-antipatterns.md).

# Design System

All UI work — layout, color, typography, spacing, component selection, UX behavior — must follow [`docs/STYLEGUIDE.md`](./docs/STYLEGUIDE.md). Use the tokens defined in `src/renderer/src/assets/main.css` (the canonical source) and the shadcn primitives in `src/renderer/src/components/ui/`. Don't invent new color values, font sizes, or shadow tiers when a documented one already covers the role.

# Electron UI Validation

- Always run tests and agent-launched apps in the background with `ORCA_BACKGROUND_LAUNCH=1`.
- Never steal monitor focus or reveal test windows: no `show()`, `showInactive()`, `bringToFront()`, `app.focus()`, or OS activation. Use CDP screenshots of hidden renderers.
- Keep native-focus and visible-window tests paused on the user's desktop; run them on an isolated display or CI.
- Rebuild modified launch-policy code before running an app (stale build wrappers are not safe).
- Use the `$electron` skill and Playwright CDP for rendered Orca UI checks. Do not use computer-use for Orca UI validation.
- Rendered UI E2E checks need an explicit, reproducible viewport and state.
- Screenshot presentational components without Electron: `pnpm fixtures:shot <id>` ([fixtures](docs/agents-md-refs/component-fixtures.md)).
- Screenshots/GIFs: dev build with seeded data, fixtures or mockups only; never real data.

# Code Style

## Avoid Comments

- Only use when code does not describe
- BE CONCISE. 1 LINE if possible (why not how)

# First Class Citizens

Every change must consider these areas:

1. Cross-Platform Support (mac/linux/windows)
   - Guard platform-specific behavior at runtime; use platform-aware shortcuts, paths, and existing process wrappers. Before changing platform-specific code, processes, shells, shortcuts, paths, or native modules, read [`docs/agents-md-refs/cross-platform-support.md`](./docs/agents-md-refs/cross-platform-support.md).
2. Remote hosts
   - Features should work locally and on remote hosts
3. Mobile
4. Folder Workspaces
   - Don't assume every workspace is a git worktree.

# Footguns

## Git / GitHub

If changing code around `git`, `gh`, source-control, or review behavior read [`docs/agents-md-refs/git-workflow.md`](./docs/agents-md-refs/git-workflow.md).

For a failed GitHub Actions run, inspect the failed jobs and retry with `gh run rerun <run-id> --failed --repo stablyai/orca`. Preserve successful jobs; use a full rerun only when the failure requires revalidating them. A code fix needs a new push and fresh checks, not a retry of the old SHA.

# Tests

Avoid adding low-value tests. These might be fine for development but offer negative value when checked in. [Anti-patterns](./docs/agents-md-refs/test-antipatterns.md)

## Merging Upstream Release Tags

Upstream cuts each release tag from a different point on `main`, so consecutive versions are routinely **not** ancestors of each other — `v1.4.183` and `v1.4.184` each hold commits the other lacks. Merging a tag therefore sends the merge base back, and everything the previously merged tag introduced looks like a local change. Two consequences: "we have it, upstream doesn't" no longer means the fork wrote it (keep it by default, then verify the files it references still exist), and Git's clean auto-merge of the **non-conflicting** hunks can splice two release lines into a syntax error that appears in no conflict list. Run `pnpm exec oxlint` before committing any upstream merge. See [`docs/reference/upstream-release-tag-lineage.md`](./docs/reference/upstream-release-tag-lineage.md); `config/scripts/merge-upstream.mjs` enforces both guards automatically.

## macOS CJK Input Methods (fork-local patch)

`shouldBypassXtermForMacNativeText` in `src/renderer/src/components/terminal-pane/input/keyboard/xterm-bypass-policy.ts` carries a patch this fork maintains and upstream does not have, so it will keep meeting `git merge origin/main`. Upstream's IME regression corpus is Apple's own input methods only; with a third-party IME (Sogou) xterm claims every unmodified ASCII-punctuation keydown before macOS can hand it to the input method, and 、，。？ all reach the PTY as their Latin key. Read the block comment at the top of that file and [`docs/reference/macos-ime-punctuation.md`](./docs/reference/macos-ime-punctuation.md) — including the conflict-resolution table — before changing or merging that function.

## Workspace symlinks (fork-local patch)

This fork opens workspace symlinks whose targets live outside the project, and classifies linked folders before activation. Before changing filesystem authorization or explorer link handling, read [`docs/agents-md-refs/workspace-symlinks.md`](./docs/agents-md-refs/workspace-symlinks.md); upstream authorization and listing refactors have removed both behaviors before.

## Local macOS Builds (this fork)

`pnpm build:mac` emits x64 + arm64 DMGs and both zips. Only the **arm64 DMG** is wanted here — the x64 slice is never installed, and the zips exist solely to feed the updater, which a local build does not use. Use the arm64-only script instead:

```bash
pnpm run build:mac:arm64                 # full build → dist/orca-macos-arm64.dmg
pnpm run build:mac:arm64 --package-only  # repackage without redoing build:desktop et al.
```

It runs [`config/scripts/build-mac-arm64-local.mjs`](./config/scripts/build-mac-arm64-local.mjs), which deletes previous DMGs from `dist/` first (each is ~760 MB and electron-builder never evicts older ones), runs the desktop/computer/notification-status/electron-runtime steps, then packages `--mac dmg --arm64` with the local version identity.

Never wire in a personal Apple signing identity or notarization — the local Apple Development certificate is expired, `forceCodeSigning` is off outside release builds, and electron-builder skipping the _Apple_ signature is the expected outcome. Clear quarantine after installing: `xattr -dr com.apple.quarantine /Applications/Orca.app`.

The build does sign the bundle with a **self-signed local certificate**, and that is not cosmetic: macOS keys TCC grants to the designated requirement, so an ad-hoc bundle loses Accessibility and Screen Recording on every rebuild and the Computer Use helper stops working. Read [`docs/reference/macos-local-codesigning.md`](./docs/reference/macos-local-codesigning.md) before touching the mac signing path — in particular, `codesign --deep` does not reach `Contents/Resources/Orca Computer Use.app`, which must be signed explicitly.

Never hand-edit the version in `package.json`; `getLocalBuildIdentity()` stamps `<version>-local.<timestamp>.<commit>` into the packaged app only, which keeps `git merge origin/main` conflict-free.
