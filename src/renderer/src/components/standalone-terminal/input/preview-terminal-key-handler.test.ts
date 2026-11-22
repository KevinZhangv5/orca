// @vitest-environment happy-dom
// Fork-local: upstream deleted this file when the preview moved to the IME bridge
// (AgentTerminalPreview.test.tsx covers that side). It stays because the bridge only
// claims allowlisted input sources — see docs/reference/macos-ime-punctuation.md.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Terminal } from '@xterm/xterm'
import { installPreviewTerminalKeyHandler } from './preview-terminal-key-handler'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture supplies only the interface members exercised by this test.
const shortcutPlatform = vi.hoisted(() => ({ value: 'linux' as 'darwin' | 'linux' }))
vi.mock('@/lib/keyboard/shortcut-platform', () => ({
  getShortcutPlatform: () => shortcutPlatform.value
}))
vi.mock('@/store/index', () => ({
  useAppStore: { getState: () => ({ keybindings: undefined }) }
}))

describe('preview terminal IME action ownership', () => {
  let handler: ((event: KeyboardEvent) => boolean) | null
  let writeTerminalClipboardText: ReturnType<typeof vi.fn>

  beforeEach(() => {
    handler = null
    shortcutPlatform.value = 'linux'
    writeTerminalClipboardText = vi.fn(async () => undefined)
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: { ui: { writeTerminalClipboardText } }
    })
  })

  function install(kittyKeyboardFlags = 0): void {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture supplies only the interface members exercised by this test.
    const terminal = {
      attachCustomKeyEventHandler: (next: (event: KeyboardEvent) => boolean) => {
        handler = next
      },
      hasSelection: () => true,
      getSelection: () => 'selected'
    } as unknown as Terminal
    installPreviewTerminalKeyHandler({
      terminal,
      // Why: the third-party-IME case this file pins is exactly the one the bridge does not claim.
      claimImeKeyEvent: () => false,
      pasteClipboardText: vi.fn(),
      sendInput: vi.fn(),
      getShortcutContext: () => ({
        clientPlatform: 'linux',
        macOptionAsAlt: 'false',
        keybindings: undefined,
        terminalInput: null,
        getKittyKeyboardFlags: () => kittyKeyboardFlags,
        terminalShortcutPolicy: 'orca-first'
      })
    })
  }

  function copyEvent(isComposing: boolean): KeyboardEvent {
    const event = new KeyboardEvent('keydown', {
      bubbles: true,
      ctrlKey: true,
      isComposing,
      key: 'C',
      shiftKey: true
    })
    Object.defineProperty(event, 'keyCode', { value: 13 })
    return event
  }

  it('refuses the marked real key shape before the copy action', () => {
    install()

    expect(handler?.(copyEvent(true))).toBe(true)
    expect(writeTerminalClipboardText).not.toHaveBeenCalled()
  })

  it('leaves the ordinary copy shortcut unchanged', () => {
    install()

    expect(handler?.(copyEvent(false))).toBe(false)
    expect(writeTerminalClipboardText).toHaveBeenCalledWith('selected')
  })

  it('lets macOS own the recorded unmarked initial jamo', () => {
    shortcutPlatform.value = 'darwin'
    install()
    const event = new KeyboardEvent('keydown', { key: 'ㄱ' })
    Object.defineProperties(event, {
      code: { value: 'KeyR' },
      keyCode: { value: 82 }
    })

    expect(handler?.(event)).toBe(false)
  })

  it('leaves ordinary unmodified Latin input with xterm', () => {
    shortcutPlatform.value = 'darwin'
    install()
    const event = new KeyboardEvent('keydown', { code: 'KeyR', key: 'r' })
    Object.defineProperty(event, 'keyCode', { value: 82 })

    expect(handler?.(event)).toBe(true)
  })

  it('leaves physical Backslash to native macOS keypress', () => {
    shortcutPlatform.value = 'darwin'
    install()

    expect(handler?.(new KeyboardEvent('keydown', { code: 'Backslash', key: '\\' }))).toBe(false)
  })

  it('still leaves Backslash to the input method under the flags TUIs push', () => {
    shortcutPlatform.value = 'darwin'
    install(0b11)

    expect(handler?.(new KeyboardEvent('keydown', { code: 'Backslash', key: '\\' }))).toBe(false)
  })

  it('keeps physical Backslash in xterm once kitty asks for all keys', () => {
    shortcutPlatform.value = 'darwin'
    install(0b1001)

    expect(handler?.(new KeyboardEvent('keydown', { code: 'Backslash', key: '\\' }))).toBe(true)
  })
})
