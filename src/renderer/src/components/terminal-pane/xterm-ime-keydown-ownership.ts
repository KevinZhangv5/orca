import type { Terminal } from '@xterm/xterm'

/**
 * Second half of the fork-local macOS IME patch — see the block comment at the
 * top of `xterm-bypass-policy.ts` and docs/reference/macos-ime-punctuation.md.
 *
 * Bypassing a keydown gets the keystroke to the input method, but the commit it
 * produces then has to reach the PTY, and xterm drops it:
 *
 *   _keyDown()      sets `_keyDownSeen = true` BEFORE consulting
 *                   attachCustomKeyEventHandler, so returning false leaves the
 *                   flag set on a keydown xterm never processed.
 *   _inputEvent()   requires `!ev.composed || !this._keyDownSeen` before it will
 *                   triggerDataEvent an `insertText`. Real user input is always
 *                   `composed: true`, so a set flag rejects the commit outright.
 *
 * That guard exists to stop a keypress and an input event double-sending the
 * same character. When we bypass, xterm produced nothing to double, so the guard
 * has nothing to protect and only swallows the IME's text.
 *
 * Recorded on Sogou Pinyin, 破折号 (Shift+-) — the shape xterm has no path for,
 * an IME commit that carries a keydown but no composition at all:
 *
 *   keydown      key:'_'  code:'Minus'  keyCode:229  shift:true   (not preventDefaulted)
 *   beforeinput  data:'——'  inputType:'insertText'  isComposing:false
 *   input        data:'——'  inputType:'insertText'  isComposing:false
 *   keyup        key:'_'  keyCode:189
 *
 * Every event arrives intact and unprevented, and nothing reaches the terminal.
 * xterm's own IME path is `compositionend`, which this never enters — Sogou
 * commits punctuation straight through `insertText`.
 *
 * Double-send safety: `_inputEvent` still checks `_keyPressHandled` after this
 * flag, and that one is honest — set by `_keyPress`, cleared on every `_keyUp`.
 * Under a Latin layout the bypassed key does emit a keypress, xterm sends the
 * character there, and the input event is refused by that second guard. Only the
 * IME case, which has no keypress, gets through.
 *
 * Remove this once xterm clears `_keyDownSeen` itself on a false return from
 * attachCustomKeyEventHandler (the correct upstream fix), or once its
 * `_inputEvent` learns the composition-less IME commit.
 */
export function releaseXtermKeyDownOwnership(terminal: Terminal): void {
  const core = '_core' in terminal ? terminal._core : null
  if (
    core &&
    typeof core === 'object' &&
    '_keyDownSeen' in core &&
    typeof core._keyDownSeen === 'boolean'
  ) {
    core._keyDownSeen = false
  }
}
