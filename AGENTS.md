# 开发规范

新功能使用新分支开发，一个分支可以有多个功能，就是按照次，建分支一次就用一个分支

新开分支之前，先把旧的分支，询问用户建议要提交

构建复用已有的命令，还有之前的经验，不要不看经验的情况下，直接构建

# Useful Commands

- **Before handoff**: `pnpm check:changed --maxWorkers=2` (format, lint, typecheck, affected tests, ratchets; cached when nothing changed)
- **Typecheck**: `pnpm tc` (or `tc:node` / `tc:cli` / `tc:web`)
- **Test**: `pnpm test [path/to/file.test.ts]`; affected only: `pnpm test:changed [path] --maxWorkers=2` ([details](.github/CONTRIBUTING.md#targeting-local-tests))
- **Lint**: `oxlint`; format: `pnpm format`
- **清理构建产物**：结束相关 worktree 里的构建、开发服务和测试后，运行 `pnpm clean:build --apply`，清理所有本地 Git worktree 中可重建的打包、编译产物及构建缓存。用 `pnpm clean:build` 预览。保留源码、未提交改动、已安装依赖和跨版本测试缓存。脚本位于 `config/scripts/clean-build-artifacts.mjs`。

# Checks

- **Gate**: `pnpm check:changed` runs format, lint, typecheck, the tests that import your changes, and the ratchets your paths select, and prints only failures. Run it once when you are done editing (and again after a rebase or fix), then push. A pass is cached, so don't rerun it "to be sure", and don't also run `pnpm tc`, `pnpm lint`, or the full suite. Never `--no-verify`.
- **While iterating**: run only what you touched: `pnpm test <file.test.ts> --maxWorkers=2`, `pnpm tc:node|tc:web|tc:cli`, `pnpm exec oxlint <files>`, `pnpm exec oxfmt --write <files>`. Transitive tests and the full suite are CI's job ([details](.github/CONTRIBUTING.md#targeting-local-tests)).
- Run checks in the foreground with `timeout 900`. Don't background them and poll with `sleep`.
- Stacked PRs: `ORCA_CODE_QUALITY_BASE=<ref>` or `--base=<ref>`; `--base=HEAD` covers only uncommitted edits.
- CI: `gh pr checks --watch` or `gh run watch <id> --compact --exit-status` (no polling). Read failures with `gh run view <id> --log-failed`; for long logs, filter with `grep -nE "error|FAIL|✗"` instead of tailing.

# Repo Rules

- Ensure main is always releasable
- Never break the CI. If it's broken, merge fixes.
- **Do not add tests by default.** Low-value tests cost more than they catch. Add one only when it fails if your change is reverted, hardcodes its expected values (never computed by production code, locale files, or mocks), and runs at the single layer that owns the behavior. Never test copy/translations, CSS classes, constants, third-party libraries, private state, timing, or work counts. If you touch a test like that, delete it instead of updating it. One exception: a perf contract in a `*.performance.test.{ts,tsx,mjs}` file may count work ([rules](./docs/agents-md-refs/test-antipatterns.md#perf-contracts)). If not convinced see [anti-patterns](./docs/agents-md-refs/test-antipatterns.md).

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

# Code Style

## Reuse Before Reimplementing

Before writing new logic at any scale extend or generalize it instead of building a parallel version.

## Avoid Comments

- Only use when code does not describe
- BE CONCISE. 1 LINE if possible (why not how)

## File and Module Naming

Never use vague names like `helpers`, `utils`, `common`, `misc`, or `shared-stuff` for files, folders, or modules. They carry zero info and tend to become dumping grounds. Name files after what they _actually_ contain — prefer the concrete domain concept (e.g. `tab-group-state.ts`, `terminal-orphan-cleanup.ts`) over the generic role (`tabs-helpers.ts`, `terminal-utils.ts`). If you find yourself reaching for `helpers`, the file probably has more than one responsibility and should be split, or there's a better name hiding in the code that describes what the functions operate on.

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
