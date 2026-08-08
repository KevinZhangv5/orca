import { keybindingMatchesInput } from '../../../../shared/keybindings'

// Why: when a CLI activates kitty progressive enhancement (CSI > N u), xterm's
// KittyKeyboard encoder turns every modifier chord — including plain Cmd+C —
// into a CSI-u sequence with `cancel: true`, which calls preventDefault() on
// the keydown. That preventDefault suppresses Chromium's native `copy` event,
// so xterm's own `copy` listener on its container never fires and the
// selection is never written to the clipboard.
//
// Fix: intercept in `attachCustomKeyEventHandler` and return `false` for chords
// that should bubble to the browser / host (clipboard, native menu). Returning
// `false` makes xterm bail *before* the kitty encoder runs, so the browser's
// copy pipeline and the OS-level keybinding both fire normally.
//
// ─────────────────────────────────────────────────────────────────────────────
// FORK-LOCAL PATCH — macOS third-party CJK input methods (Sogou et al.)
// Read this before resolving a merge conflict in `shouldBypassXtermForMacNativeText`.
// Longer writeup, including the recorded event traces: docs/reference/macos-ime-punctuation.md
//
// Symptom this fork fixes: with Sogou Pinyin active, every Chinese punctuation
// mark came out as its Latin key instead — 、 as `/` or `\`, ，as `,`, ？as `?`.
// Broken in both a plain shell and inside Claude Code. Reported against the
// build that merged upstream `main` at 17b3dff3c4.
//
// Root cause is in xterm, not here. `evaluateKeyboardEvent` claims EVERY
// single-character key at `keyCode >= 48` that carries no Ctrl/Alt/Meta — Shift
// does not exempt it. It calls `triggerDataEvent(ev.key)` with the Latin
// character and preventDefaults the keydown, so macOS never hands the keystroke
// to the input method and no text event is produced at all. Recorded
// first-party on `com.sogou.inputmethod.pinyin`: pressing 、 yields a bare
// keydown/keyup pair — `{key:'/', code:'Slash', keyCode:191, isComposing:false}`
// — with no keypress, no beforeinput, no compositionstart, and a literal `/` at
// the PTY. Letters are unaffected because an IME routes those through a real
// composition (keyCode 229), which xterm does yield.
//
// Why upstream did not catch it: #13128 ("return IME composition ownership to
// xterm") deleted Orca's own composition layer, which had been absorbing this.
// That refactor was driven by Korean and Japanese defects (#12164 glyph
// doubling, #12179 / #11878 / #12151 the Windows MS-Korean Shift family, #11919
// the WSL shifted-jamo newline) and its macOS regression corpus is Apple
// Pinyin, Cangjie, 2-Set Korean, and Vietnamese — recorded against Apple's own
// input methods. No third-party Chinese IME is covered. Upstream shipped a
// single `event.code === 'Backslash'` special case ("preserve native macOS
// input-method punctuation") because Apple Pinyin puts 、 on Backslash; Sogou
// puts it on Slash, so that case never fires for these users. It was also gated
// on "kitty is active at all", which broke it again under any TUI that pushes
// flags — and under a shell left holding stale flags after one exited.
//
// Our fix generalizes both axes: match the CHARACTER CLASS (ASCII punctuation)
// rather than one physical key, allow Shift, and narrow the kitty gate to the
// one flag bit that actually asks for printable keys as escape codes.
//
// Resolving a conflict here:
//   - Upstream widening its own special case (more `code` values, a Sogou
//     branch, an input-source probe) does not supersede this. Keep the class
//     test; it is strictly broader and needs no per-IME table.
//   - Upstream fixing it in xterm's `evaluateKeyboardEvent` instead (via
//     config/patches/xterm-src) DOES supersede this. Verify with the trace in
//     the doc, then delete `isAsciiPunctuationText` and its tests.
//   - Do not re-add a `shiftKey` early return. Shift+/ is ？, Shift+\ is ｜,
//     Shift+- is the 破折号 — all rewritten, all reached only past that guard.
//   - Do not extend the class to letters or digits. See isAsciiPunctuationText.
// ─────────────────────────────────────────────────────────────────────────────

export type XtermBypassEvent = {
  type: string
  key: string
  code?: string
  keyCode?: number
  repeat?: boolean
  defaultPrevented?: boolean
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
}

export type XtermBypassOptions = {
  isMac: boolean
  kittyKeyboardFlags?: number
  /** True when the terminal has a current text selection — Ctrl+C on
   *  Windows/Linux should only bubble to clipboard when something is selected,
   *  otherwise it must reach the shell as SIGINT. */
  hasSelection: boolean
}

export const TERMINAL_INTERRUPT_INPUT = '\x03'
const TERMINAL_MODIFIER_KEYS = new Set(['Alt', 'AltGraph', 'Control', 'Meta', 'Shift'])

/** kitty progressive-enhancement bit 0b1000 — "report all keys as escape codes".
 *  Only at this level does the application ask for printable keys as CSI-u
 *  instead of text; flags 1/2/4 still receive plain characters. */
const KITTY_REPORT_ALL_KEYS = 0b1000

function isSingleNonAsciiPrintableText(key: string): boolean {
  const chars = Array.from(key)
  if (chars.length !== 1) {
    return false
  }
  const codePoint = chars[0].codePointAt(0)
  return codePoint !== undefined && codePoint >= 0x80
}

/**
 * ASCII punctuation — the character class a CJK input method rewrites without
 * ever opening a composition.
 *
 * Why this class and not a physical-key list: which key carries which mark is
 * per-IME (Sogou puts 、 on Slash, Apple Pinyin on Backslash) and Shift folds
 * more in (Shift+/ → ？, Shift+\ → ｜). The one thing they share is that the
 * keydown still reports the *Latin* character, so `key` reads as plain ASCII
 * punctuation and nothing in the event marks it as IME-owned.
 *
 * Letters and digits are deliberately excluded: an IME takes those through a
 * composition (keyCode 229), which xterm already yields, and routing them the
 * long way round would add a keypress hop to every keystroke of ordinary
 * typing — the hot path the terminal latency budget is written against.
 */
function isAsciiPunctuationText(key: string): boolean {
  if (key.length !== 1) {
    return false
  }
  const codePoint = key.codePointAt(0)
  if (codePoint === undefined || codePoint < 0x21 || codePoint > 0x7e) {
    return false
  }
  return !/[0-9A-Za-z]/.test(key)
}

export function shouldBypassXtermForMacNativeText(
  event: XtermBypassEvent,
  isMac: boolean,
  kittyKeyboardFlags = 0
): boolean {
  if (
    !isMac ||
    !isXtermHandledKeyEvent(event.type) ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey
  ) {
    return false
  }
  // Why: macOS key bindings can replace layout text only after keydown; leave keypress/input to Chromium.
  // The punctuation half is the fork-local IME patch — see the block at the top of this file before
  // changing it, and docs/reference/macos-ime-punctuation.md for the recorded traces.
  return (
    isSingleNonAsciiPrintableText(event.key) ||
    ((kittyKeyboardFlags & KITTY_REPORT_ALL_KEYS) === 0 && isAsciiPunctuationText(event.key))
  )
}

function isXtermHandledKeyEvent(type: string): boolean {
  return type === 'keydown' || type === 'keyup'
}

function isTerminalInterruptCKey(event: XtermBypassEvent): boolean {
  const normalizedKey = event.key.toLowerCase()
  const logicalKeyAvailable = normalizedKey !== '' && normalizedKey !== 'unidentified'
  return logicalKeyAvailable ? normalizedKey === 'c' : event.code === 'KeyC' || event.keyCode === 67
}

function isPlainCtrlC(event: XtermBypassEvent): boolean {
  return (
    isTerminalInterruptCKey(event) &&
    event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey
  )
}

function matchesClipboardBinding(
  binding: string,
  event: XtermBypassEvent,
  platform: NodeJS.Platform
): boolean {
  return keybindingMatchesInput(binding, event, platform)
}

/**
 * Decide whether plain Ctrl+C should bypass xterm's kitty CSI-u encoder and
 * be sent as ETX through Terminal.input() instead.
 */
export function shouldHandleTerminalInterruptKeyboardEvent(
  event: XtermBypassEvent,
  options: XtermBypassOptions
): boolean {
  if (!isXtermHandledKeyEvent(event.type) || !isPlainCtrlC(event)) {
    return false
  }

  if (options.isMac) {
    return true
  }

  return !options.hasSelection
}

export function shouldSuppressTerminalInterruptKeyup(event: XtermBypassEvent): boolean {
  return (
    event.type === 'keyup' &&
    isTerminalInterruptCKey(event) &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey
  )
}

export function shouldSuppressTerminalModifierKeyboardEvent(event: XtermBypassEvent): boolean {
  return isXtermHandledKeyEvent(event.type) && TERMINAL_MODIFIER_KEYS.has(event.key)
}

/**
 * Decide whether a chord should bypass xterm's key handlers so the native
 * browser pipeline (Chromium `copy` event, Electron menu accelerators) or
 * layout-aware text event can handle it instead of the kitty CSI-u encoder.
 */
export function shouldBypassXtermKeyboardEvent(
  event: XtermBypassEvent,
  options: XtermBypassOptions
): boolean {
  if (!isXtermHandledKeyEvent(event.type)) {
    return false
  }

  const { isMac, hasSelection } = options
  if (shouldBypassXtermForMacNativeText(event, isMac, options.kittyKeyboardFlags ?? 0)) {
    return true
  }
  const platformModifierHeld = isMac
    ? event.metaKey && !event.ctrlKey
    : event.ctrlKey && !event.metaKey

  if (event.defaultPrevented && platformModifierHeld) {
    // Why: window-level Orca shortcuts may have already handled the chord but
    // not stopped propagation. Do not let xterm also send that shortcut to
    // the shell.
    return true
  }

  if (
    event.shiftKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    isSingleNonAsciiPrintableText(event.key)
  ) {
    // Why: xterm's kitty encoder derives shifted key codes from physical
    // `code` (KeyA -> Latin "a"). Bypass keydown so Chromium emits layout text
    // via keypress, and bypass keyup so xterm doesn't leak the release CSI-u.
    return true
  }

  if (isMac) {
    // Why: window-level handlers already consume other Cmd chords before xterm
    // sees them in Electron. Web clients still need paste to bubble to
    // Chromium's native paste event instead of xterm's Kitty encoder.
    return (
      matchesClipboardBinding('Mod+C', event, 'darwin') ||
      matchesClipboardBinding('Mod+V', event, 'darwin')
    )
  }

  // Windows/Linux: standard clipboard bindings bubble; Ctrl+C only bubbles
  // with a selection (otherwise it's SIGINT and must reach the shell).
  if (matchesClipboardBinding('Ctrl+Shift+C', event, 'linux')) {
    return true
  }
  if (matchesClipboardBinding('Ctrl+C', event, 'linux') && hasSelection) {
    return true
  }
  if (
    matchesClipboardBinding('Ctrl+V', event, 'linux') ||
    matchesClipboardBinding('Ctrl+Shift+V', event, 'linux')
  ) {
    return true
  }
  if (matchesClipboardBinding('Shift+Insert', event, 'linux')) {
    return true
  }

  return false
}
