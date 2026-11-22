# macOS CJK Input-Method Punctuation

## Scope

This documents a **fork-local patch**. It is not upstream and upstream has no
equivalent, so it will keep meeting `git merge origin/main` in
`src/renderer/src/components/terminal-pane/input/keyboard/xterm-bypass-policy.ts`. The code
carries an abbreviated version of this in a block comment; this file holds the
recorded evidence and the conflict-resolution rules.

Affected surface: the terminal pane on macOS, for anyone using a CJK input
method — verified against Sogou Pinyin, by construction also covering Apple
Pinyin, Cangjie, Wubi, and any IME that rewrites ASCII punctuation.

## Symptom

Every Chinese punctuation mark reaches the PTY as its Latin key instead:

| Typed         | Expected | Actual |
| ------------- | -------- | ------ |
| `/`           | 、       | `/`    |
| `\`           | 、       | `\`    |
| `,`           | ，       | `,`    |
| `.`           | 。       | `.`    |
| `?` (Shift+/) | ？       | `?`    |

Reproduces in a plain shell and inside Claude Code alike. Switching between
Chinese input methods does not help — the input method is never consulted.

First seen on the build that merged upstream `main` at `17b3dff3c4`.

## Root Cause

The defect is in xterm, not in Orca's policy layer.
`evaluateKeyboardEvent` claims every single-character key at `keyCode >= 48`
that carries no Ctrl/Alt/Meta — **Shift does not exempt it**:

```js
} else if (ev.key && !ev.ctrlKey && !ev.altKey && !ev.metaKey && ev.keyCode >= 48 && ev.key.length === 1) {
  result.key = ev.key
}
```

xterm then `triggerDataEvent`s that Latin character and preventDefaults the
keydown. A preventDefaulted keydown is never handed to the macOS input method,
so the IME cannot rewrite it and Chromium emits no text event at all.

Letters and digits are unaffected because an IME takes those through a real
composition (`keyCode 229`), which xterm does yield.

### Recorded trace

Captured first-party over CDP against the running dev instance, input source
`com.sogou.inputmethod.pinyin`, focus in `.xterm-helper-textarea`, pressing the
、 key. Both capture and bubble phases were instrumented:

```
keydown  key:"/"  code:"Slash"  keyCode:191  isComposing:false  defaultPrevented:false
keyup    key:"/"  code:"Slash"  keyCode:191
keyup:bubble
```

Two things to read off it:

1. **No `keypress`, no `beforeinput`, no `input`, no `composition*`.** The
   input method never saw the key.
2. **No `keydown:bubble` row** — the keydown was stopped between capture and
   bubble, i.e. xterm claimed and preventDefaulted it. (A `Shift` keydown
   recorded in the same session _does_ have its bubble row, because the policy
   already yields modifier keys.)

## Why Upstream Missed It

`17b3dff3c4` — _refactor(terminal): return IME composition ownership to xterm
(#13128)_ — deleted Orca's own composition layer, which had been absorbing this
case. The refactor was driven by Korean and Japanese defects: #12164 (Korean
glyph doubling), the Windows MS-Korean Shift family (#12179, #11878, #12151,
#11946, #12152), #11919 (WSL shifted-jamo newline), and the Korean TUI
line-break rows (STA-3237, STA-3222, STA-3129). Its macOS regression corpus is
Apple Pinyin (`com.apple.inputmethod.SCIM.ITABC`), Cangjie, 2-Set Korean, and
Vietnamese — all Apple's own input methods. **No third-party Chinese IME is
covered.**

Upstream did notice the punctuation class ("fix: preserve native macOS
input-method punctuation" in that PR's log) and shipped one special case:

```ts
isSingleNonAsciiPrintableText(event.key) || (!kittyKeyboardActive && event.code === 'Backslash')
```

Two independent reasons it does not hold up:

- **Wrong axis.** Apple Pinyin puts 、 on Backslash; Sogou puts it on Slash.
  Keying on one physical key covers one IME. Nothing covers ，。？；：「」.
- **Wrong gate.** `!kittyKeyboardActive` means "kitty is on at all", so the
  case stops firing under any TUI that pushes flags — Claude Code pushes
  disambiguate (1) — and under a plain shell left holding stale flags after one
  exits. `TerminalKittyKeyboardModeTracker` documents that replay/reattach can
  strand flags, which is why the shell case reproduced too.

## The Patch

`shouldBypassXtermForMacNativeText` in `xterm-bypass-policy.ts`:

1. Match the **character class** — a single ASCII punctuation character
   (`0x21..0x7e`, excluding `0-9A-Za-z`) — instead of one physical `code`. This
   covers all 32 ASCII punctuation keys and both IMEs' 、 without a per-IME
   table, and picks up shifted forms for free.
2. **Allow Shift.** `Shift+/` is ？, `Shift+\` is ｜, `Shift+-` is the 破折号.
   The previous early return on `shiftKey` put all of them out of reach.
3. **Narrow the kitty gate** to `flags & 0b1000` ("report all keys as escape
   codes"). That is the only level at which an application asks for printable
   keys as CSI-u; flags 1/2/4 still expect plain text, so bypassing there
   produces byte-identical results.

Letters and digits are deliberately excluded: an IME routes those through a
composition xterm already yields, and sending them the long way round would add
a keypress hop to every keystroke of ordinary typing — the hot path the
terminal latency budget is written against.

Bypassing is safe under a Latin layout because the native path produces the
same character: keydown is not preventDefaulted, Chromium emits keypress, the
helper textarea receives the character, and xterm's own input handler
`triggerDataEvent`s it. Only the route changes, not the bytes.

The dashboard's terminal preview
(`standalone-terminal/input/preview-terminal-key-handler.ts`) shares this policy and was
converted from a boolean `kittyKeyboardActive` to the flags number so it takes
the same fix.

## Second Defect: xterm Swallows the Commit It Was Handed

Bypassing gets the keystroke to the input method. Getting the IME's _commit_
back out needs a second fix, in
`terminal-pane/xterm-ime-keydown-ownership.ts`.

xterm sets `_keyDownSeen = true` at the top of `_keyDown`, **before** consulting
`attachCustomKeyEventHandler`. `_inputEvent` then requires
`!ev.composed || !this._keyDownSeen` before it will `triggerDataEvent` an
`insertText`. Real user input is always `composed: true`, so a set flag rejects
the commit outright — on a keydown xterm never processed.

Recorded on Sogou Pinyin, 破折号 (`Shift+-`), the shape xterm has no path for —
an IME commit carrying a keydown but **no composition at all**:

```
keydown      key:"_"  code:"Minus"  keyCode:229  shift:true   defaultPrevented:false
keydown:bubble                                                (reached bubble — not claimed)
beforeinput  data:"——"  inputType:"insertText"  isComposing:false
input        data:"——"  inputType:"insertText"  isComposing:false
keyup        key:"_"  keyCode:189
```

Every event arrives intact and unprevented; nothing reaches the terminal.
xterm's own IME path is `compositionend`, which this never enters. Note the
keydown reports `keyCode: 229` — the IME already owns it — while the earlier 、
trace reported the real `keyCode: 191`. Both shapes exist and neither is served.

`releaseXtermKeyDownOwnership` clears the flag when we bypass. Double-sending is
prevented by `_keyPressHandled`, the second guard inside `_inputEvent`: under a
Latin layout the bypassed key still emits a keypress, xterm sends the character
there, and the input event is refused by that guard. Only the IME case, which
has no keypress, gets through. That flag is honest — set by `_keyPress`, cleared
on every `_keyUp` — unlike `_keyDownSeen`.

The correct upstream fix is one line in xterm: clear `_keyDownSeen` on a false
return from `attachCustomKeyEventHandler`. It is not done as a patch here
because `config/patches` requires regenerating a 7.3 MB bundle and a lockfile
hash for a behavior we can reach from the call site — see
[xterm-patch-regeneration.md](./xterm-patch-regeneration.md) if you decide to
move it there anyway.

## Resolving a Merge Conflict

| Upstream change                                                                                                  | What to do                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Widens its own special case — more `code` values, a Sogou branch, an input-source probe                          | **Keep ours.** The class test is strictly broader and needs no per-IME table. Take any unrelated hunks from theirs.                                                                                                                                                                     |
| Fixes it inside xterm's `evaluateKeyboardEvent` (via `config/patches/xterm-src`)                                 | **Theirs supersedes ours.** Reproduce the trace above first; if the IME now receives the key, delete `isAsciiPunctuationText` and its tests.                                                                                                                                            |
| Re-introduces a `shiftKey` early return                                                                          | **Reject it.** Shift+/ ？, Shift+\ ｜, Shift+- 破折号 are all reached only past that guard.                                                                                                                                                                                             |
| Extends the class to letters or digits                                                                           | **Reject it.** That is the typing hot path; see above.                                                                                                                                                                                                                                  |
| Touches the kitty gate                                                                                           | Keep `& 0b1000`. Any "is kitty on" boolean reintroduces the Claude-Code and stale-flags cases.                                                                                                                                                                                          |
| Moves the preview's IME ownership into a bridge/forwarder (`preview-terminal-ime-bridge.ts`, `claimImeKeyEvent`) | **Keep both.** Let the bridge claim first, then fall through to this policy — the forwarder only claims input sources on its allowlist, which is exactly the case this patch exists for. `preview-terminal-key-handler.test.ts` is fork-local for the same reason; upstream deleted it. |
| Bumps `@xterm/xterm`                                                                                             | Re-check `_keyDownSeen` in `_keyDown` / `_inputEvent`. If upstream now clears it on a false handler return, delete `xterm-ime-keydown-ownership.ts` and its call sites. Its unit test pins the no-op path for a renamed field, so a bump alone will not fail loudly — verify by hand.   |

## Verifying

Unit coverage lives in `xterm-bypass-policy.test.ts` — the recorded Sogou `/`
row, the rest of the punctuation class including shifted forms, and a negative
pinning letters and digits to xterm's hot path.

For a live check, the dev runner prints a CDP endpoint on startup
(`[orca-dev] Remote debugging on http://127.0.0.1:<port>`). Attach, install a
capture-and-bubble listener for `keydown`/`keypress`/`beforeinput`/`input`/
`composition*` on `window`, focus a terminal pane, and type the punctuation. A
fixed build shows `beforeinput`/`input` carrying the CJK character; the broken
one shows the bare keydown/keyup pair above.

Note that Vite HMR does not re-run `attachCustomKeyEventHandler`, which is
registered once per pane — restart `pnpm dev` rather than trusting a hot
update when testing a change to this file.
