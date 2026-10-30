import { describe, expect, it } from 'vitest'
import type { Terminal } from '@xterm/xterm'
import { releaseXtermKeyDownOwnership } from './xterm-ime-keydown-ownership'

function terminalWithCore(core: unknown): Terminal {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture supplies only the interface members exercised by this test.
  return { _core: core } as unknown as Terminal
}

describe('releaseXtermKeyDownOwnership', () => {
  it('clears the flag that makes xterm refuse the input method’s commit', () => {
    const core = { _keyDownSeen: true }
    releaseXtermKeyDownOwnership(terminalWithCore(core))
    expect(core._keyDownSeen).toBe(false)
  })

  it('leaves an already-clear flag alone', () => {
    const core = { _keyDownSeen: false }
    releaseXtermKeyDownOwnership(terminalWithCore(core))
    expect(core._keyDownSeen).toBe(false)
  })

  it('does not invent the field when a future xterm drops it', () => {
    // Why: the field is private. If upstream renames or removes it — which is the
    // outcome we want, since clearing it is xterm's job — this must no-op rather
    // than graft a dead property onto the core and read as still working.
    const core: Record<string, unknown> = {}
    releaseXtermKeyDownOwnership(terminalWithCore(core))
    expect('_keyDownSeen' in core).toBe(false)
  })

  it('survives a terminal with no core at all', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: This widens fixture fields so tests can change their initially empty values.
    expect(() => releaseXtermKeyDownOwnership({} as Terminal)).not.toThrow()
  })
})
