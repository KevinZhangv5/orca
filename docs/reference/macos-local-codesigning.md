# macOS Local Code Signing (this fork)

Local builds are signed with a self-signed certificate. Not to look shippable — to
stop macOS from throwing away the app's permission grants.

## The problem

macOS keys every TCC grant (Accessibility, Screen Recording, Apple Events, Input
Monitoring) to the bundle's **designated requirement**, not its path or bundle ID.
An unsigned or ad-hoc build produces a requirement that cannot serve as a stable
identity:

| Bundle                  | Before               | Designated requirement                                                 |
| ----------------------- | -------------------- | ---------------------------------------------------------------------- |
| `Orca.app`              | linker-signed ad-hoc | `Identifier=Electron`, `Info.plist=not bound`, `Sealed Resources=none` |
| `Orca Computer Use.app` | ad-hoc               | `cdhash H"16f2…" or cdhash H"80b4…"`                                   |

Two distinct failures follow:

- The outer bundle's Info.plist and resources are not sealed, and its code-signing
  identifier is the generic `Electron` rather than `com.stablyai.orca`. macOS
  refuses to persist Accessibility or Screen Recording for such a bundle — the
  checkbox either will not stick or reverts on relaunch.
- The Computer Use helper — which is what actually holds the Accessibility and
  Screen Recording grants, since `macos-computer-use-permissions.ts` launches it
  standalone via `open -n` — has a requirement that is a bare cdhash. Every
  rebuild changes the cdhash, so a grant made minutes ago stops matching. The row
  stays in System Settings looking enabled while every check fails.

## The fix

A self-signed certificate makes the requirement cdhash-independent:

```
designated => identifier "com.stablyai.orca" and certificate leaf = H"dbb6…"
designated => identifier "com.stablyai.orca.computer-use" and certificate leaf = H"dbb6…"
```

Grant once, and every later build still matches. The certificate is deliberately:

- **not an Apple identity** — no Developer ID, no Team ID, no notarization;
- **not added to the trust store** — `codesign` signs happily with an untrusted
  leaf, and TCC needs a stable requirement, not a trusted anchor. `security
  find-identity -v` will keep reporting `CSSMERR_TP_NOT_TRUSTED`; that is expected.

Gatekeeper still has no reason to accept the app on its own, so clearing
quarantine after installing remains necessary.

## Commands

```bash
pnpm run codesign:local:setup                    # create the cert (idempotent; build does this automatically)
pnpm run build:mac:arm64                         # signs as part of packaging
pnpm run codesign:local /Applications/Orca.app   # re-sign an installed app + reset its stale TCC rows
```

`codesign:local` also runs `tccutil reset` for both bundle IDs, because rows
recorded against a previous ad-hoc cdhash survive re-signing without matching it.

## Constraints

- **Sign nested apps explicitly.** `codesign --deep` does not recurse into
  `Contents/Resources`, so it silently skips `Orca Computer Use.app` — the one
  bundle whose identity matters most here. `NESTED_SIGN_TARGETS` in
  [`sign-mac-local-build.mjs`](../../config/scripts/sign-mac-local-build.mjs)
  covers it, and it must be signed _before_ the outer bundle seals its resources.
- **Do not reuse this on the release path.** `resolveLocalMacCodesignIdentity()`
  returns `null` when `isMacRelease` is set, so a release build still fails on a
  missing Apple identity instead of quietly shipping a self-signed artifact.
- **Regenerating the certificate revokes every grant.** The leaf hash is part of
  the requirement. Deleting and recreating it means re-granting each permission.
- **Do not modify the bundle after signing.** Signing seals `Contents/Resources`;
  anything that writes inside the installed app invalidates the signature and TCC
  starts rejecting it again. Re-run `codesign:local` if that happens.
