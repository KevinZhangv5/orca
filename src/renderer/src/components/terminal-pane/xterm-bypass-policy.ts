import { keybindingMatchesInput } from '../../../../shared/keybindings'
import { getLayoutBaseCharacterForCode } from '../../lib/keyboard-layout/layout-base-character'
import {
  isTerminalImeCandidateDigitKeyEvent,
  isTerminalImeCandidateSelectionKeyEvent
} from './terminal-ime-candidate-key-release-guard'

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
// STATUS after merging v1.4.182-rc.1: upstream #13288 ("claim printable
// keydowns structurally") deleted the input-source allowlist and now claims
// EVERY single-character keydown in `terminal-ime-native-text-forwarder.ts`,
// which runs before this policy in the pane and in the preview bridge. That
// covers the whole punctuation class on every input source, so the pane no
// longer calls `shouldBypassXtermForMacNativeText` — upstream's own test pins
// it to `false` there. The function survives only as the fallback behind the
// fork-local `preview-terminal-key-handler.ts`.
//
// Resolving a conflict here:
//   - Upstream widening its own special case (more `code` values, a Sogou
//     branch, an input-source probe) does not supersede this. Keep the class
//     test; it is strictly broader and needs no per-IME table.
//   - Upstream fixing the starvation generally — in xterm's
//     `evaluateKeyboardEvent` (config/patches/xterm-src) or by claiming the
//     keydown before xterm sees it, as #13288 does — DOES supersede this for
//     whichever call site the general fix runs in front of.
//   - Do not re-add a `shiftKey` early return. Shift+/ is ？, Shift+\ is ｜,
//     Shift+- is the 破折号 — all rewritten, all reached only past that guard.
//   - Do not extend the class to letters or digits. See isAsciiPunctuationText.
// ─────────────────────────────────────────────────────────────────────────────

export type XtermBypassEvent = {
  type: string
  key: string
  code?: string
  keyCode?: number
  isComposing?: boolean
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

export type XtermImeKeyboardOptions = {
  compositionActive: boolean
  /** True while Linux/Sogou candidate-selection keys (Space/digits) are
   *  IME-owned: live composition plus a short post-compositionend window. */
  candidateKeyGuardActive: boolean
  /** True when the pending-release guard already matched this specific event. */
  pendingCandidateKeyReleaseActive: boolean
  /** True for the narrow Linux path where the IME emits an orphaned letter
   *  keyup but no composition/input events before its candidate digit. */
  linuxOrphanCandidateDigitGuardActive?: boolean
  /** True when the most recent preedit was Hangul, where a digit ends the
   *  syllable and is literal text. Only the orphan-keyup guard is barred from
   *  claiming it (#15299): ibus-hangul's Hanja lookup table does index by digit,
   *  but only over a live preedit the composition guards already own. */
  hangulPreedit?: boolean
  // Required so no caller silently falls back to non-mac 229 suppression,
  // which re-swallows the first key after a macOS IME input-source switch.
  isMac: boolean
  // Required Linux/Windows split: Linux passes standalone 229 keydowns like
  // macOS; the Windows-only suppression guards its preedit-diff race (preedit
  // can hit the textarea before compositionstart and be flushed by the diff).
  isLinux: boolean
}

export const TERMINAL_INTERRUPT_INPUT = '\x03'
const TERMINAL_MODIFIER_KEYS = new Set(['Alt', 'AltGraph', 'Control', 'Meta', 'Shift'])
const TERMINAL_IME_OWNED_KEYS = new Set([
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'Backspace',
  'Delete',
  'End',
  'Enter',
  'Escape',
  'Home',
  'PageDown',
  'PageUp'
])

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

/**
 * Fallback for key handlers that run without the structural native-text
 * forwarder in front of them — currently only the dashboard preview
 * (`preview-terminal-key-handler.ts`), where it fires after the preview IME
 * bridge declines. The terminal pane no longer calls this: upstream #13288
 * claims every printable keydown in the forwarder, which covers the whole
 * punctuation class without an input-source allowlist.
 */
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

/** Returns whether the Linux orphan-keyup window may claim this digit. */
function claimsOrphanCandidateDigit(
  event: XtermBypassEvent,
  options: XtermImeKeyboardOptions
): boolean {
  return (
    options.linuxOrphanCandidateDigitGuardActive === true &&
    isTerminalImeCandidateDigitKeyEvent(event) &&
    // Why: the orphan window arms off a bare keyup and cannot see which engine
    // produced it, so a Hangul syllable's terminating digit must opt out.
    options.hangulPreedit !== true
  )
}

/** Returns whether xterm must not process an IME-owned keyboard event. */
export function shouldSuppressTerminalImeKeyboardEvent(
  event: XtermBypassEvent,
  options: XtermImeKeyboardOptions
): boolean {
  const {
    compositionActive,
    candidateKeyGuardActive,
    pendingCandidateKeyReleaseActive,
    isMac,
    isLinux
  } = options
  const suppressCandidateKey =
    isLinux &&
    (pendingCandidateKeyReleaseActive ||
      (candidateKeyGuardActive && isTerminalImeCandidateSelectionKeyEvent(event)) ||
      claimsOrphanCandidateDigit(event, options))
  if (event.type === 'keypress') {
    // Why: a suppressed candidate keydown is not preventDefault-ed by xterm,
    // so its native keypress still fires and _keyPress would forward the
    // literal Space/digit to the PTY.
    return suppressCandidateKey
  }
  if (!isXtermHandledKeyEvent(event.type)) {
    return false
  }
  // Why: IMEs own Process-key / composing keystrokes — letting xterm translate
  // them corrupts committed CJK text. Bare macOS/Linux keydown 229 is exempt:
  // it must reach xterm's CompositionHelper so it can schedule its textarea
  // diff (macOS: first key after an input-source switch; Linux: Sogou/fcitx
  // candidate commits outside a composition session). Windows keeps full
  // suppression until verified against its preedit-diff race.
  const passesStandalone229Keydown = isMac || isLinux
  return (
    event.isComposing === true ||
    (event.keyCode === 229 &&
      (event.type !== 'keydown' || compositionActive || !passesStandalone229Keydown)) ||
    (compositionActive && TERMINAL_IME_OWNED_KEYS.has(event.key)) ||
    suppressCandidateKey
  )
}

/** Returns whether a candidate keydown needs native default prevention. */
export function shouldPreventDefaultTerminalImeCandidateKey(
  event: XtermBypassEvent,
  options: XtermImeKeyboardOptions
): boolean {
  // Why: returning false from attachCustomKeyEventHandler does not
  // preventDefault — the candidate keydown would still fire a keypress and
  // write into the helper textarea, where a later 229 diff could flush the
  // leaked selector to the PTY.
  return (
    event.type === 'keydown' &&
    options.isLinux &&
    ((options.candidateKeyGuardActive && isTerminalImeCandidateSelectionKeyEvent(event)) ||
      claimsOrphanCandidateDigit(event, options))
  )
}

/**
 * A logical key a Latin layout could have produced. Only then is `key` authoritative:
 * Dvorak moving `c` elsewhere is a real remap and must be honoured.
 */
function isLatinLetterKey(normalizedKey: string): boolean {
  return normalizedKey.length === 1 && normalizedKey >= 'a' && normalizedKey <= 'z'
}

function isTerminalInterruptCKey(event: XtermBypassEvent): boolean {
  const normalizedKey = event.key.toLowerCase()
  if (isLatinLetterKey(normalizedKey)) {
    return normalizedKey === 'c'
  }
  // A non-Latin input source reports its own glyph here — a Hangul jamo on Korean 2-Set,
  // Cyrillic es on Russian — and cannot express a control chord in `key` at all. Ask the
  // layout map what this physical key produces unmodified: for an IME layered over a Latin
  // layout that answers `c`, and for a Dvorak base it answers `j`, which correctly declines.
  const layoutBaseKey = event.code
    ? getLayoutBaseCharacterForCode(event.code)?.toLowerCase()
    : undefined
  if (layoutBaseKey !== undefined && isLatinLetterKey(layoutBaseKey)) {
    return layoutBaseKey === 'c'
  }
  // Why the physical fallback: on a true non-Latin *layout* the map is non-Latin too, so it
  // cannot answer the question either. Terminals resolve control chords by physical position,
  // so KeyC is the interrupt. Empty and Unidentified land here as they always did.
  return event.code === 'KeyC' || event.keyCode === 67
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
