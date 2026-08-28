# Design System

All UI work — layout, color, typography, spacing, component selection, UX behavior — must follow [`docs/STYLEGUIDE.md`](./docs/STYLEGUIDE.md). Use the tokens defined in `src/renderer/src/assets/main.css` (the canonical source) and the shadcn primitives in `src/renderer/src/components/ui/`. Don't invent new color values, font sizes, or shadow tiers when a documented one already covers the role. When STYLEGUIDE.md is silent, follow the resolution order in its final section.

## Electron UI Validation

Use the `$electron` skill and Playwright CDP for rendered Orca UI checks. Do not use computer-use for Orca UI validation.

# Style
## Concise/Brief Non-obviosu comments ONLY
  * DO NOT: be verbose, explain the obvious, walk through the code ("WHY not HOW")
  * BE CONCISE. 1 LINE if possible

## Lint Rules: Do Not Disable Max Lines

NEVER add a `max-lines` disable (`eslint-disable max-lines`, `oxlint-disable max-lines`, or line-specific variants), and never add a per-file `max-lines` bump in `mobile/.oxlintrc.json`.

## File and Module Naming

Never use vague names like `helpers`, `utils`, `common`, `misc`, or `shared-stuff` for files, folders, or modules. They carry zero info and tend to become dumping grounds. Name files after what they _actually_ contain — prefer the concrete domain concept (e.g. `tab-group-state.ts`, `terminal-orphan-cleanup.ts`) over the generic role (`tabs-helpers.ts`, `terminal-utils.ts`). If you find yourself reaching for `helpers`, the file probably has more than one responsibility and should be split, or there's a better name hiding in the code that describes what the functions operate on.

## Type Declarations: Prefer `.ts` Over `.d.ts`

# Considerations
## Worktree Safety

Always use the primary working directory (the worktree) for all file reads and edits. Never follow absolute paths from subagent results that point to the main repo.

## Cross-Platform Support

Orca targets macOS, Linux, and Windows. Keep all platform-dependent behavior behind runtime checks:

- **Keyboard shortcuts**: Never hardcode `e.metaKey`. Use a platform check (`navigator.userAgent.includes('Mac')`) to pick `metaKey` on Mac and `ctrlKey` on Linux/Windows. Electron menu accelerators should use `CmdOrCtrl`.
- **Shortcut labels in UI**: Display `⌘` / `⇧` on Mac and `Ctrl+` / `Shift+` on other platforms.
- **File paths**: Use `path.join` or Electron/Node path utilities — never assume `/` or `\`.
- **Windows setup scripts**: the setup/issue-command runner is a `.cmd` batch file unless the script starts with a `#!` line — never derive that from the user's terminal-shell preference, and never launch a `.cmd` runner with a bare `cmd.exe /c` from a Git Bash pane (MSYS rewrites the `/c`). See [`docs/reference/windows-setup-shell.md`](./docs/reference/windows-setup-shell.md).
- **Windows child processes**: start them through `runProcess`/`spawnProcess` in `src/shared/child-process/` — never `child_process` directly. It pins `windowsHide`, refuses `shell: true`, and encodes `.cmd`/`.bat` arguments so neither `CommandLineToArgvW` nor `cmd.exe` mangles them. A ratchet test fails on any new direct import.
- **Windows process enumeration**: read the table through `src/main/windows/windows-process-table.ts`, never by forking `powershell.exe`. See [`docs/reference/windows-process-enumeration.md`](./docs/reference/windows-process-enumeration.md).
- **WSL commands**: build argv with `buildWslExecArgs` (always `--exec` — under `--`, `wsl.exe` expands `$name` in every argument and silently rewrites the script), and fence anything whose stdout you parse with `buildWslCapturedLoginShellCommand`, because the interactive login shell prints the distro banner to stdout. See [`docs/reference/wsl-command-execution.md`](./docs/reference/wsl-command-execution.md).
- **Linux native modules**: keep the glibc floor at Ubuntu 20.04 / glibc 2.31. A module compiled from source on a newer runner can reference symbol versions absent on the floor and crash the app on startup. See [`docs/reference/linux-glibc-compatibility.md`](./docs/reference/linux-glibc-compatibility.md); packaging fails if a bundled native binary needs newer glibc.

## Merging Upstream Release Tags

Upstream cuts each release tag from a different point on `main`, so consecutive versions are routinely **not** ancestors of each other — `v1.4.183` and `v1.4.184` each hold commits the other lacks. Merging a tag therefore sends the merge base back, and everything the previously merged tag introduced looks like a local change. Two consequences: "we have it, upstream doesn't" no longer means the fork wrote it (keep it by default, then verify the files it references still exist), and Git's clean auto-merge of the **non-conflicting** hunks can splice two release lines into a syntax error that appears in no conflict list. Run `pnpm exec oxlint` before committing any upstream merge. See [`docs/reference/upstream-release-tag-lineage.md`](./docs/reference/upstream-release-tag-lineage.md); `config/scripts/merge-upstream.mjs` enforces both guards automatically.

## macOS CJK Input Methods (fork-local patch)

`shouldBypassXtermForMacNativeText` in `src/renderer/src/components/terminal-pane/xterm-bypass-policy.ts` carries a patch this fork maintains and upstream does not have, so it will keep meeting `git merge origin/main`. Upstream's IME regression corpus is Apple's own input methods only; with a third-party IME (Sogou) xterm claims every unmodified ASCII-punctuation keydown before macOS can hand it to the input method, and 、，。？ all reach the PTY as their Latin key. Read the block comment at the top of that file and [`docs/reference/macos-ime-punctuation.md`](./docs/reference/macos-ime-punctuation.md) — including the conflict-resolution table — before changing or merging that function.

## SSH Use Case

All changes must consider the SSH use case. Don't assume local-only execution. Before changing anything that reports on, stops, or lists remote work, follow [`docs/reference/ssh-execution-boundary.md`](./docs/reference/ssh-execution-boundary.md): the execution host owns everything that touches execution, and loss of contact is never evidence of process death — the verdict vocabulary is `live` / `unverifiable` / `exited`, with no synonyms.

## Folder Workspace Use Case

All changes must consider folder workspaces as well as git worktrees. Don't assume every workspace is a git worktree.

## Remote Wire Compatibility

Clients and remote Orca servers update independently, so mixed versions are the normal state. Before changing anything a paired client and host exchange — RPC params, stream frames, or the content either side publishes over them — follow [`docs/reference/remote-wire-compatibility.md`](./docs/reference/remote-wire-compatibility.md). A new optional field is safe; a new stream opcode must be capability-negotiated because decoders drop unknown opcodes silently; and changing what the host publishes reaches old clients even with no wire change.

## Git Binary Compatibility

Orca runs the user's Git binary on native, WSL, and SSH hosts, which may all have different versions. Treat Git 2.25 as the core-workflow baseline and follow [`docs/reference/git-compatibility.md`](./docs/reference/git-compatibility.md).

When adding or changing a Git command:

- Check when every subcommand and option was introduced. For newer behavior, keep a baseline-compatible fallback or degrade safely.
- Use `GitCapabilityCache` with a narrow unsupported-error predicate so recurring operations do not retry a known-invalid command. Do not rely only on `git --version`; wrappers such as `simple-git` do not remove host-version differences.
- Scope capability state to the host that executes Git: native, WSL distro, SSH provider, or relay connection. Cover the first fallback, later cached calls, concurrent probes, and relevant host isolation in tests.
- Keep the real-binary compatibility contract in PR CI current. When adopting a newer Git feature, add its version boundary so the preferred command and fallback both run against representative Git releases.
- Preserve commands that begin with global Git options such as `-c` before the subcommand, including auto-maintenance suppression used by worktree-create fetches.

## Git Provider Compatibility

Source-control and review changes must consider GitLab and other supported git providers, not only GitHub. Keep provider-specific behavior behind explicit checks, and avoid GitHub-only naming for generic review concepts.

## GitHub CLI Usage

Be mindful of the user's `gh` CLI API rate limit — batch requests where possible and avoid unnecessary calls. All code, commands, and scripts must be compatible with macOS, Linux, and Windows.

## Local macOS Builds (this fork)

`pnpm build:mac` emits x64 + arm64 DMGs and both zips. Only the **arm64 DMG** is wanted here — the x64 slice is never installed, and the zips exist solely to feed the updater, which a local build does not use. Use the arm64-only script instead:

```bash
pnpm run build:mac:arm64                 # full build → dist/orca-macos-arm64.dmg
pnpm run build:mac:arm64 --package-only  # repackage without redoing build:desktop et al.
```

It runs [`config/scripts/build-mac-arm64-local.mjs`](./config/scripts/build-mac-arm64-local.mjs), which deletes previous DMGs from `dist/` first (each is ~760 MB and electron-builder never evicts older ones), runs the desktop/computer/notification-status/electron-runtime steps, then packages `--mac dmg --arm64` with the local version identity.

Never wire in a personal Apple signing identity or notarization — the local Apple Development certificate is expired, `forceCodeSigning` is off outside release builds, and electron-builder skipping the *Apple* signature is the expected outcome. Clear quarantine after installing: `xattr -dr com.apple.quarantine /Applications/Orca.app`.

The build does sign the bundle with a **self-signed local certificate**, and that is not cosmetic: macOS keys TCC grants to the designated requirement, so an ad-hoc bundle loses Accessibility and Screen Recording on every rebuild and the Computer Use helper stops working. Read [`docs/reference/macos-local-codesigning.md`](./docs/reference/macos-local-codesigning.md) before touching the mac signing path — in particular, `codesign --deep` does not reach `Contents/Resources/Orca Computer Use.app`, which must be signed explicitly.

Never hand-edit the version in `package.json`; `getLocalBuildIdentity()` stamps `<version>-local.<timestamp>.<commit>` into the packaged app only, which keeps `git merge origin/main` conflict-free.
