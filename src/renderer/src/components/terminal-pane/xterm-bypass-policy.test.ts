import { describe, expect, it } from 'vitest'
import {
  shouldBypassXtermForMacNativeText,
  isAppOwnedCopyChord,
  shouldBypassXtermKeyboardEvent,
  shouldPreventDefaultTerminalImeCandidateKey,
  shouldSuppressTerminalImeKeyboardEvent
} from './xterm-bypass-policy'
import { event } from './xterm-bypass-event-fixture'

describe('shouldBypassXtermKeyboardEvent — macOS', () => {
  const opts = { isMac: true, hasSelection: true }
  const noSel = { isMac: true, hasSelection: false }

  it('bubbles Cmd+C so Chromium copy fires and xterm populates clipboard', () => {
    // Kitty encoding cancels Cmd+C keydown and suppresses the browser copy event unless bypassed.
    expect(
      shouldBypassXtermKeyboardEvent(event({ key: 'c', code: 'KeyC', metaKey: true }), opts)
    ).toBe(true)
  })

  it('bubbles Cmd+C in a plain shell with no selection', () => {
    expect(
      shouldBypassXtermKeyboardEvent(event({ key: 'c', code: 'KeyC', metaKey: true }), noSel)
    ).toBe(true)
  })

  it.each([1, 2, 3, 8, 31])('lets unselected Cmd+C reach Kitty flags %i', (flags) => {
    for (const type of ['keydown', 'keyup']) {
      for (const repeat of [false, true]) {
        const chord = event({ type, key: 'c', code: 'KeyC', metaKey: true, repeat })
        expect(shouldBypassXtermKeyboardEvent(chord, { ...noSel, kittyKeyboardFlags: flags })).toBe(
          false
        )
        expect(shouldBypassXtermKeyboardEvent(chord, { ...opts, kittyKeyboardFlags: flags })).toBe(
          true
        )
        expect(
          shouldBypassXtermKeyboardEvent(
            { ...chord, defaultPrevented: true },
            { ...noSel, kittyKeyboardFlags: flags }
          )
        ).toBe(true)
      }
    }
  })

  it('bubbles Cmd+V so web clients receive the native paste event', () => {
    expect(
      shouldBypassXtermKeyboardEvent(event({ key: 'v', code: 'KeyV', metaKey: true }), noSel)
    ).toBe(true)
  })

  it('matches Cmd+C by produced logical key rather than physical key', () => {
    expect(
      shouldBypassXtermKeyboardEvent(event({ key: 'c', code: 'KeyJ', metaKey: true }), opts)
    ).toBe(true)
    expect(
      shouldBypassXtermKeyboardEvent(event({ key: 'j', code: 'KeyC', metaKey: true }), opts)
    ).toBe(false)
  })

  it('does NOT bubble other Cmd chords — Orca window handlers intercept them before xterm', () => {
    // Other Cmd shortcuts are consumed before xterm by keyboard-handlers.ts, including select-all under Kitty.
    const cases = [
      event({ key: 'a', code: 'KeyA', metaKey: true }),
      event({ key: 't', code: 'KeyT', metaKey: true })
    ]
    for (const e of cases) {
      expect(shouldBypassXtermKeyboardEvent(e, opts)).toBe(false)
    }
  })

  it('bubbles already-handled Cmd app shortcuts so kitty does not also write to shell', () => {
    // An app shortcut may preventDefault without stopping propagation; never send it to the PTY too.
    expect(
      shouldBypassXtermKeyboardEvent(
        event({ key: 'b', code: 'KeyB', defaultPrevented: true, metaKey: true }),
        opts
      )
    ).toBe(true)
    expect(
      shouldBypassXtermKeyboardEvent(
        event({
          key: 'ArrowLeft',
          code: 'ArrowLeft',
          defaultPrevented: true,
          metaKey: true,
          altKey: true
        }),
        opts
      )
    ).toBe(true)
  })

  it('does not bubble Cmd+Shift+C — already intercepted in keyboard-handlers.ts', () => {
    expect(
      shouldBypassXtermKeyboardEvent(
        event({ key: 'C', code: 'KeyC', metaKey: true, shiftKey: true }),
        opts
      )
    ).toBe(false)
  })

  it('does not bubble Ctrl chords — those must reach the shell', () => {
    // Ctrl+C is SIGINT, Ctrl+D is EOF, etc. — xterm must see them.
    expect(
      shouldBypassXtermKeyboardEvent(event({ key: 'c', code: 'KeyC', ctrlKey: true }), opts)
    ).toBe(false)
    expect(
      shouldBypassXtermKeyboardEvent(event({ key: 'd', code: 'KeyD', ctrlKey: true }), opts)
    ).toBe(false)
  })

  it('does not bubble Cmd+Ctrl combos (unusual; defer to xterm)', () => {
    expect(
      shouldBypassXtermKeyboardEvent(
        event({ key: 'c', code: 'KeyC', metaKey: true, ctrlKey: true }),
        opts
      )
    ).toBe(false)
  })

  it('does not bubble already-handled Ctrl chords on macOS', () => {
    expect(
      shouldBypassXtermKeyboardEvent(
        event({ key: 'c', code: 'KeyC', defaultPrevented: true, ctrlKey: true }),
        opts
      )
    ).toBe(false)
  })

  it('does not bubble plain letters — those are normal input', () => {
    expect(shouldBypassXtermKeyboardEvent(event({ key: 'c', code: 'KeyC' }), opts)).toBe(false)
  })

  it('no longer special-cases Backslash — the native-text forwarder owns it', () => {
    // Structural native-input claims cover every printable key, replacing the old physical Backslash exception.
    for (const type of ['keydown', 'keyup', 'keypress']) {
      for (const kittyKeyboardFlags of [0, 1]) {
        expect(
          shouldBypassXtermKeyboardEvent(event({ type, key: '\\', code: 'Backslash' }), {
            ...noSel,
            kittyKeyboardFlags
          })
        ).toBe(false)
      }
    }
  })

  it('bubbles Shift+non-ASCII printable text so the active keyboard layout wins', () => {
    expect(
      shouldBypassXtermKeyboardEvent(event({ key: 'Ф', code: 'KeyA', shiftKey: true }), opts)
    ).toBe(true)
  })

  it('bubbles Shift+non-ASCII keyup so kitty does not emit a Latin release sequence', () => {
    expect(
      shouldBypassXtermKeyboardEvent(
        event({ type: 'keyup', key: 'Ф', code: 'KeyA', shiftKey: true }),
        opts
      )
    ).toBe(true)
  })

  it('does not bubble Shift+non-ASCII keypress because that carries the layout text', () => {
    expect(
      shouldBypassXtermKeyboardEvent(
        event({ type: 'keypress', key: 'Ф', code: 'KeyA', shiftKey: true }),
        opts
      )
    ).toBe(false)
  })

  it('does not bubble Shift+Latin printable text', () => {
    expect(
      shouldBypassXtermKeyboardEvent(event({ key: 'A', code: 'KeyA', shiftKey: true }), opts)
    ).toBe(false)
  })

  it('leaves ordinary Shift+Space available to the terminal', () => {
    expect(
      shouldBypassXtermKeyboardEvent(event({ key: ' ', code: 'Space', shiftKey: true }), opts)
    ).toBe(false)
  })
})

describe('isAppOwnedCopyChord', () => {
  const cmdC = event({ key: 'c', code: 'KeyC', metaKey: true })
  const kittyApp = { isMac: true, hasSelection: false, kittyKeyboardFlags: 1 }

  it('gives unselected macOS Cmd+C to an app that negotiated Kitty reporting', () => {
    expect(isAppOwnedCopyChord(cmdC, kittyApp)).toBe(true)
  })

  it('keeps Orca copy for a selection, a plain shell, other chords, and other platforms', () => {
    expect(isAppOwnedCopyChord(cmdC, { ...kittyApp, hasSelection: true })).toBe(false)
    expect(isAppOwnedCopyChord(cmdC, { ...kittyApp, kittyKeyboardFlags: 0 })).toBe(false)
    expect(isAppOwnedCopyChord(cmdC, { ...kittyApp, kittyKeyboardFlags: undefined })).toBe(false)
    expect(isAppOwnedCopyChord({ ...cmdC, shiftKey: true }, kittyApp)).toBe(false)
    const ctrlShiftC = event({ key: 'C', code: 'KeyC', ctrlKey: true, shiftKey: true })
    expect(isAppOwnedCopyChord(ctrlShiftC, { ...kittyApp, isMac: false })).toBe(false)
  })
})

describe('shouldSuppressTerminalImeKeyboardEvent — macOS', () => {
  const idle = {
    isMac: true,
    isLinux: false,
    compositionActive: false,
    candidateKeyGuardActive: false,
    pendingCandidateKeyReleaseActive: false
  }
  const composing = {
    isMac: true,
    isLinux: false,
    compositionActive: true,
    candidateKeyGuardActive: true,
    pendingCandidateKeyReleaseActive: false
  }

  it('suppresses keyboard events while Chromium reports active IME composition', () => {
    expect(
      shouldSuppressTerminalImeKeyboardEvent(
        event({ key: 'Backspace', code: 'Backspace', isComposing: true }),
        idle
      )
    ).toBe(true)
  })

  it('lets standalone Process keys reach xterm so its CompositionHelper can diff text', () => {
    expect(
      shouldSuppressTerminalImeKeyboardEvent(
        event({ key: 'Process', code: 'KeyN', keyCode: 229 }),
        idle
      )
    ).toBe(false)
  })

  it('lets an idle Linux Process keydown reach xterm when Chromium marks it composing', () => {
    expect(
      shouldSuppressTerminalImeKeyboardEvent(
        event({ key: 'Process', code: 'Comma', keyCode: 229, isComposing: true }),
        { ...idle, isMac: false, isLinux: true }
      )
    ).toBe(false)
  })

  it('suppresses standalone Process keyups so kitty release reporting cannot leak', () => {
    expect(
      shouldSuppressTerminalImeKeyboardEvent(
        event({ type: 'keyup', key: 'Process', code: 'KeyN', keyCode: 229 }),
        idle
      )
    ).toBe(true)
  })

  it('suppresses Process keys while the terminal composition tracker is active', () => {
    expect(
      shouldSuppressTerminalImeKeyboardEvent(
        event({ key: 'Process', code: 'KeyN', keyCode: 229 }),
        composing
      )
    ).toBe(true)
  })

  it('does not suppress ordinary Backspace outside IME composition', () => {
    expect(
      shouldSuppressTerminalImeKeyboardEvent(event({ key: 'Backspace', code: 'Backspace' }), idle)
    ).toBe(false)
  })

  it('suppresses IME-owned editing keys while composition is active', () => {
    expect(
      shouldSuppressTerminalImeKeyboardEvent(
        event({ key: 'Backspace', code: 'Backspace' }),
        composing
      )
    ).toBe(true)
    expect(
      shouldSuppressTerminalImeKeyboardEvent(
        event({ key: 'ArrowDown', code: 'ArrowDown' }),
        composing
      )
    ).toBe(true)
  })

  it('does not suppress ordinary text keys solely because composition is active', () => {
    expect(
      shouldSuppressTerminalImeKeyboardEvent(event({ key: 'a', code: 'KeyA' }), composing)
    ).toBe(false)
  })

  it('does not suppress keypress events because they carry committed text', () => {
    expect(
      shouldSuppressTerminalImeKeyboardEvent(
        event({ type: 'keypress', key: '中', code: '', isComposing: true }),
        idle
      )
    ).toBe(false)
  })

  it('does not apply the Linux/Sogou candidate guard to macOS', () => {
    expect(
      shouldSuppressTerminalImeKeyboardEvent(event({ key: ' ', code: 'Space' }), composing)
    ).toBe(false)
    expect(
      shouldSuppressTerminalImeKeyboardEvent(
        event({ type: 'keypress', key: '2', code: 'Digit2' }),
        composing
      )
    ).toBe(false)
    expect(
      shouldPreventDefaultTerminalImeCandidateKey(event({ key: ' ', code: 'Space' }), composing)
    ).toBe(false)
  })
})

// Fork-local. The pane routes printable keydowns through the structural claim in
// terminal-ime-native-text-forwarder.ts (upstream #13288); this predicate is the
// fallback the dashboard preview's key handler still runs behind its IME bridge.
// See docs/reference/macos-ime-punctuation.md for the recorded traces.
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
