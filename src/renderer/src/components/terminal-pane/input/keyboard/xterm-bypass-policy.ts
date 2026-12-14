import { keybindingMatchesInput } from '../../../../../../shared/keybindings/matching'
import { isHangulJamoKeyText } from '../ime/hangul-jamo-key'
import { getLayoutBaseCharacterForCode } from '../../../../lib/keyboard-layout/layout-base-character'
import { isTerminalImeCandidateSelectionKeyEvent } from '../ime/terminal-ime-candidate-key-release-guard'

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
  /** On Windows/Linux, Ctrl+C copies only with a selection; otherwise it must reach SIGINT. */
  hasSelection: boolean
  /** iOS/iPadOS WebKit may compose CJK through field rewrites without a composition session; see terminal-ios-hangul-preedit.ts. */
  isIosWeb?: boolean
}

export type XtermImeKeyboardOptions = {
  compositionActive: boolean
  /** Candidate keys remain IME-owned during composition and a short post-compositionend window. */
  candidateKeyGuardActive: boolean
  /** True when the pending-release guard already matched this specific event. */
  pendingCandidateKeyReleaseActive: boolean
  // Require explicit macOS policy so fallback 229 suppression cannot swallow the first key after an input-source switch.
  isMac: boolean
  // Keep Windows preedit-diff suppression separate from macOS/Linux standalone 229 commits.
  isLinux: boolean
  // Android soft keyboards send letters and Backspace as bare 229 keydowns that xterm must see to commit (#50460).
  isAndroid: boolean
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

// iOS field edits need native printable-key defaults; bypass keypress too so xterm cannot duplicate the preedit commit.
export function shouldBypassXtermForIosTextEdit(
  event: XtermBypassEvent,
  isIosWeb: boolean
): boolean {
  if (!isIosWeb || event.ctrlKey || event.metaKey || event.altKey) {
    return false
  }
  if (event.isComposing === true) {
    // Real composition sessions stay with xterm’s CompositionHelper.
    return false
  }
  if (!isXtermHandledKeyEvent(event.type) && event.type !== 'keypress') {
    return false
  }
  // Only jamo has a downstream preedit sender; claiming Cyrillic/kana would swallow every path to the PTY.
  return isHangulJamoKeyText(event.key)
}

export function shouldSuppressTerminalImeKeyboardEvent(
  event: XtermBypassEvent,
  options: XtermImeKeyboardOptions
): boolean {
  const {
    compositionActive,
    candidateKeyGuardActive,
    pendingCandidateKeyReleaseActive,
    isMac,
    isLinux,
    isAndroid
  } = options
  const suppressCandidateKey =
    isLinux &&
    (pendingCandidateKeyReleaseActive ||
      (candidateKeyGuardActive && isTerminalImeCandidateSelectionKeyEvent(event)))
  if (event.type === 'keypress') {
    // A bypassed keydown still fires native keypress; suppress IME-owned selectors there too.
    return suppressCandidateKey
  }
  if (!isXtermHandledKeyEvent(event.type)) {
    return false
  }
  // Suppress composing/Process keys, but let bare macOS/Linux/Android 229 schedule commit diffs; Windows retains suppression for its preedit race.
  const passesStandalone229Keydown = isMac || isLinux || isAndroid
  const passesIdleComposing229Keydown =
    event.type === 'keydown' &&
    event.keyCode === 229 &&
    event.isComposing === true &&
    !compositionActive &&
    passesStandalone229Keydown
  return (
    (event.isComposing === true && !passesIdleComposing229Keydown) ||
    (event.keyCode === 229 &&
      (event.type !== 'keydown' || compositionActive || !passesStandalone229Keydown)) ||
    (compositionActive && TERMINAL_IME_OWNED_KEYS.has(event.key)) ||
    suppressCandidateKey
  )
}

export function shouldPreventDefaultTerminalImeCandidateKey(
  event: XtermBypassEvent,
  options: XtermImeKeyboardOptions
): boolean {
  // Bypass alone leaves native defaults; prevent candidate keypress/textarea edits from leaking through a later 229 diff.
  return (
    event.type === 'keydown' &&
    options.isLinux &&
    options.candidateKeyGuardActive &&
    isTerminalImeCandidateSelectionKeyEvent(event)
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
  // For non-Latin IME glyphs, consult the Latin base layout so remapped physical KeyC does not become a false interrupt.
  const layoutBaseKey = event.code
    ? getLayoutBaseCharacterForCode(event.code)?.toLowerCase()
    : undefined
  if (layoutBaseKey !== undefined && isLatinLetterKey(layoutBaseKey)) {
    return layoutBaseKey === 'c'
  }
  // True non-Latin maps cannot name logical C; use terminal physical-position fallback, also for empty/Unidentified keys.
  return event.code === 'KeyC' || event.keyCode === 67
}

export function isPlainCtrlC(event: XtermBypassEvent): boolean {
  return (
    event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey &&
    isTerminalInterruptCKey(event)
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
 * Unselected dedicated copy chords belong to an app that negotiated Kitty keyboard
 * reporting: apps like Claude Code and Codex capture the mouse, so their highlight is
 * never an xterm selection. Without negotiation, unselected copy chords still send nothing.
 */
export function isAppOwnedCopyChord(
  event: XtermBypassEvent,
  options: Pick<XtermBypassOptions, 'isMac' | 'hasSelection' | 'kittyKeyboardFlags'>
): boolean {
  if (options.hasSelection || (options.kittyKeyboardFlags ?? 0) === 0) {
    return false
  }
  return options.isMac
    ? matchesClipboardBinding('Mod+C', event, 'darwin')
    : matchesClipboardBinding('Ctrl+Shift+C', event, 'linux')
}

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

// Key equivalents of the native macOS menu items (src/main/menu/); no page handler claims them.
const MAC_NATIVE_MENU_CHORDS = ['Mod+H', 'Mod+Alt+H', 'Mod+M', 'Mod+Q', 'Mod+Ctrl+F', 'Mod+Alt+I']

/** Kitty encoding would cancel these keydowns, so the menu never sees them (#20837). */
export function isMacNativeMenuChord(event: XtermBypassEvent): boolean {
  return MAC_NATIVE_MENU_CHORDS.some((binding) => keybindingMatchesInput(binding, event, 'darwin'))
}

type XtermKeyboardBypassOptions = XtermBypassOptions & {
  /** Whether terminal.paste is bound to this chord; called only for Windows/Linux native paste chords. */
  matchesPasteBinding: (event: XtermBypassEvent) => boolean
}

/** Bypass xterm encoding for native clipboard/menu handling or layout-aware text events. */
export function shouldBypassXtermKeyboardEvent(
  event: XtermBypassEvent,
  options: XtermKeyboardBypassOptions
): boolean {
  if (shouldBypassXtermForIosTextEdit(event, options.isIosWeb === true)) {
    return true
  }
  if (!isXtermHandledKeyEvent(event.type)) {
    return false
  }

  const { isMac, hasSelection } = options
  const platformModifierHeld = isMac
    ? event.metaKey && !event.ctrlKey
    : event.ctrlKey && !event.metaKey

  if (event.defaultPrevented && platformModifierHeld) {
    // Already-handled app shortcuts must not also reach the shell when propagation continues.
    return true
  }

  if (
    event.shiftKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    isSingleNonAsciiPrintableText(event.key)
  ) {
    // Kitty derives Latin shifted codes from physical keys; use Chromium layout text and suppress release CSI-u too.
    return true
  }

  if (isAppOwnedCopyChord(event, options)) {
    return false
  }

  if (isMac) {
    // Orca's own Cmd chords are claimed earlier; web paste still needs Chromium’s native event.
    return (
      matchesClipboardBinding('Mod+C', event, 'darwin') ||
      matchesClipboardBinding('Mod+V', event, 'darwin') ||
      (!options.isIosWeb && isMacNativeMenuChord(event))
    )
  }

  // Windows/Linux: copy chords bubble, Ctrl+C only with a selection (otherwise it's SIGINT).
  // Native paste chords bubble only while bound to terminal.paste; unbound ones go to xterm,
  // which in legacy mode encodes only Ctrl+V (Ctrl+Shift+V and Shift+Insert need Kitty mode).
  if (matchesClipboardBinding('Ctrl+Shift+C', event, 'linux')) {
    return true
  }
  if (matchesClipboardBinding('Ctrl+C', event, 'linux') && hasSelection) {
    return true
  }
  if (
    matchesClipboardBinding('Ctrl+V', event, 'linux') ||
    matchesClipboardBinding('Ctrl+Shift+V', event, 'linux') ||
    matchesClipboardBinding('Shift+Insert', event, 'linux')
  ) {
    return options.matchesPasteBinding(event)
  }
  return false
}
