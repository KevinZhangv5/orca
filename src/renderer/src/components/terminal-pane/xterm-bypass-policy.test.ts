import { describe, expect, it } from 'vitest'
import {
  shouldBypassXtermForMacNativeText,
  type XtermBypassEvent
} from './input/keyboard/xterm-bypass-policy'

// Keep bypass/IME suites aligned with the complete XtermBypassEvent shape.
function event(overrides: Partial<XtermBypassEvent>): XtermBypassEvent {
  return {
    type: 'keydown',
    key: '',
    code: '',
    defaultPrevented: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...overrides
  }
}

describe('shouldBypassXtermForMacNativeText — third-party CJK punctuation', () => {
  it('leaves Backslash to the input method under the flags TUIs actually push', () => {
    // Why: Pinyin/Sogou turn this key into 、 only after keydown. Claude Code pushes
    // disambiguate (1) and event types (2); encoding those as Latin \ is the #13128
    // regression where every 、 arrived as a backslash.
    for (const kittyKeyboardFlags of [1, 0b11, 0b111]) {
      expect(
        shouldBypassXtermForMacNativeText(
          event({ key: '\\', code: 'Backslash', keyCode: 220 }),
          true,
          kittyKeyboardFlags
        )
      ).toBe(true)
    }
  })

  it('leaves the recorded Sogou 、 key to the input method', () => {
    // Recorded first-party against com.sogou.inputmethod.pinyin: pressing 、 arrives as
    // a bare Slash keydown/keyup pair — no keypress, no beforeinput, no composition —
    // because xterm claimed the keydown and preventDefaulted it, so the IME never saw
    // the key and a literal / reached the PTY. Sogou puts 、 on Slash, Apple Pinyin on
    // Backslash; keying the policy to one physical key covers only one of them.
    for (const type of ['keydown', 'keyup']) {
      expect(
        shouldBypassXtermForMacNativeText(
          event({ type, key: '/', code: 'Slash', keyCode: 191 }),
          true
        )
      ).toBe(true)
    }
  })

  it('leaves the rest of the rewritten punctuation to the input method', () => {
    // ，。；：？「」（） all ride ASCII punctuation keys the same way 、 does.
    const punctuation = [
      { key: ',', code: 'Comma', keyCode: 188 },
      { key: '.', code: 'Period', keyCode: 190 },
      { key: ';', code: 'Semicolon', keyCode: 186 },
      { key: "'", code: 'Quote', keyCode: 222 },
      { key: '[', code: 'BracketLeft', keyCode: 219 },
      { key: '`', code: 'Backquote', keyCode: 192 },
      // Shifted forms are the same class: Shift+/ is ？, Shift+9 is （.
      { key: '?', code: 'Slash', keyCode: 191, shiftKey: true },
      { key: '(', code: 'Digit9', keyCode: 57, shiftKey: true }
    ]
    for (const overrides of punctuation) {
      expect(shouldBypassXtermForMacNativeText(event(overrides), true)).toBe(true)
    }
  })

  it('keeps ordinary letters and digits on xterm’s hot path', () => {
    // Why: an IME takes these through a composition xterm already yields; adding a
    // keypress hop to every keystroke would spend the typing-latency budget.
    for (const overrides of [
      { key: 'r', code: 'KeyR', keyCode: 82 },
      { key: 'R', code: 'KeyR', keyCode: 82, shiftKey: true },
      { key: '9', code: 'Digit9', keyCode: 57 }
    ]) {
      expect(shouldBypassXtermForMacNativeText(event(overrides), true)).toBe(false)
    }
  })

  it('does not bypass the native Backslash keypress', () => {
    expect(
      shouldBypassXtermForMacNativeText(
        event({ type: 'keypress', key: '\\', code: 'Backslash', keyCode: 0x3001 }),
        true,
        0
      )
    ).toBe(false)
  })

  it('keeps chorded Backslash, and the bare key once kitty asks for all keys', () => {
    expect(
      shouldBypassXtermForMacNativeText(
        event({ key: '\\', code: 'Backslash', ctrlKey: true }),
        true,
        0
      )
    ).toBe(false)
    // 0b1000 is the only level that asks for printable keys as escape codes.
    expect(
      shouldBypassXtermForMacNativeText(event({ key: '\\', code: 'Backslash' }), true, 0b1001)
    ).toBe(false)
  })

  it('does nothing off macOS', () => {
    expect(
      shouldBypassXtermForMacNativeText(event({ key: '/', code: 'Slash', keyCode: 191 }), false)
    ).toBe(false)
  })
})
