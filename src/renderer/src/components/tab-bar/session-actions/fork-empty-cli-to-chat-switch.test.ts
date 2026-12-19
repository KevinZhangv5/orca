import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppState } from '@/store/types'
import type { RuntimeStatuses } from '@/store/slices/runtime-status/views/runtime-status-owner'
import type { TerminalTab } from '../../../../../shared/workspace-layout/terminal-tab-types'
import type * as PaneAgentConversations from '../../../lib/agent-session/identity/pane-agent-conversations'

const mocks = vi.hoisted(() => ({
  resolveCliChatResumeSource: vi.fn(),
  resolvePaneLastAgentConversation: vi.fn(),
  getKnownExecutionHostIdForWorktree: vi.fn(),
  structuredAgentSessionLaunchFeasible: vi.fn(),
  hostCapabilitiesFrom: vi.fn(),
  adoptingAgentOnHost: vi.fn(),
  adoptAgentSessionLaunchVerdict: vi.fn(),
  beginStructuredAgentSessionProvisionalLaunch: vi.fn(),
  closeMountedTerminalLeaf: vi.fn(),
  closeTerminalTab: vi.fn(),
  isWebRuntimeSessionActive: vi.fn(),
  getState: vi.fn()
}))

vi.mock('@/store/index', () => ({
  useAppStore: {
    getState: () => mocks.getState()
  }
}))

vi.mock('./cli-chat-resume-source', () => ({
  resolveCliChatResumeSource: (...args: unknown[]) => mocks.resolveCliChatResumeSource(...args)
}))

vi.mock('../../../lib/agent-session/identity/pane-agent-conversations', async (importOriginal) => {
  const actual = await importOriginal<typeof PaneAgentConversations>()
  return {
    ...actual,
    resolvePaneLastAgentConversation: (...args: unknown[]) =>
      mocks.resolvePaneLastAgentConversation(...args)
  }
})

vi.mock('@/lib/workspace/ownership/worktree-runtime-owner', () => ({
  getKnownExecutionHostIdForWorktree: (...args: unknown[]) =>
    mocks.getKnownExecutionHostIdForWorktree(...args)
}))

vi.mock('@/lib/agent-session/launch/routing/agent-session-launch-plan', () => ({
  structuredAgentSessionLaunchFeasible: (...args: unknown[]) =>
    mocks.structuredAgentSessionLaunchFeasible(...args),
  adoptAgentSessionLaunchVerdict: (...args: unknown[]) =>
    mocks.adoptAgentSessionLaunchVerdict(...args)
}))

vi.mock('@/lib/agent-session/launch/routing/agent-launch-route-input', () => ({
  hostCapabilitiesFrom: (...args: unknown[]) => mocks.hostCapabilitiesFrom(...args)
}))

vi.mock('@/lib/agent-session/structured-agent-session-provisional-tab', () => ({
  beginStructuredAgentSessionProvisionalLaunch: (...args: unknown[]) =>
    mocks.beginStructuredAgentSessionProvisionalLaunch(...args)
}))

vi.mock(
  '../../right-sidebar/ai-vault/session-actions/ai-vault-session-resume-in-chat-launch',
  () => ({
    adoptingAgentOnHost: (...args: unknown[]) => mocks.adoptingAgentOnHost(...args)
  })
)

vi.mock('../../terminal-pane/layout/close/mounted-terminal-leaf-close-registry', () => ({
  closeMountedTerminalLeaf: (...args: unknown[]) => mocks.closeMountedTerminalLeaf(...args)
}))

vi.mock('../../terminal/tab-lifecycle/terminal-tab-actions', () => ({
  closeTerminalTab: (...args: unknown[]) => mocks.closeTerminalTab(...args)
}))

vi.mock('@/runtime/web-session-tabs-sync/identity/web-runtime-session-environment', () => ({
  isWebRuntimeSessionActive: (...args: unknown[]) => mocks.isWebRuntimeSessionActive(...args)
}))

import {
  isEmptyCliToChatPending,
  resolveEmptyCliToChatTarget,
  runEmptyCliToChatSwitch,
  type EmptyCliToChatTarget
} from './fork-empty-cli-to-chat-switch'

const TAB_ID = 'tab-1'
const WORKTREE_ID = 'wt-1'
const LEAF_ID = '11111111-1111-4111-8111-111111111111'
const PANE_KEY = `${TAB_ID}:${LEAF_ID}`

function makeTab(overrides: Partial<TerminalTab> = {}): TerminalTab {
  return {
    id: TAB_ID,
    ptyId: 'pty-1',
    worktreeId: WORKTREE_ID,
    title: 'Terminal',
    customTitle: null,
    color: null,
    sortOrder: 0,
    createdAt: 1,
    ...overrides
  }
}

function makeState(
  overrides: {
    tab?: TerminalTab | null
    liveStatus?: {
      agentType?: string
      paneSleep?: { ptyId: string }
      launchAttested?: boolean
      executionHost?: 'shared'
    } | null
    sleepingSessions?: Record<string, unknown>
    layout?: AppState['terminalLayoutsByTabId'][string]
    retiredPaneKeys?: Record<string, true | string>
    closedTabIds?: Record<string, true>
    closeTab?: ReturnType<typeof vi.fn>
  } = {}
): AppState {
  const statusMap = new Map<
    string,
    {
      agentType?: string
      paneSleep?: { ptyId: string }
      launchAttested?: boolean
      executionHost?: 'shared'
    }
  >()
  if (overrides.liveStatus) {
    statusMap.set(PANE_KEY, overrides.liveStatus)
  }
  const tab = overrides.tab === undefined ? makeTab() : overrides.tab
  return {
    tabsByWorktree: tab ? { [WORKTREE_ID]: [tab] } : {},
    agentStatusByPaneKey: statusMap,
    sleepingAgentSessionsByPaneKey: overrides.sleepingSessions ?? {},
    terminalLayoutsByTabId: overrides.layout ? { [TAB_ID]: overrides.layout } : {},
    recentlyRetiredAgentStatusPaneKeys: overrides.retiredPaneKeys ?? {},
    recentlyClosedAgentStatusTabIds: overrides.closedTabIds ?? {},
    settings: {},
    closeTab: overrides.closeTab ?? vi.fn()
  } as unknown as AppState
}

const emptyStatuses = {} as RuntimeStatuses

describe('fork-empty-cli-to-chat-switch', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.resolveCliChatResumeSource.mockReturnValue(null)
    mocks.resolvePaneLastAgentConversation.mockReturnValue(null)
    mocks.getKnownExecutionHostIdForWorktree.mockReturnValue('local')
    mocks.structuredAgentSessionLaunchFeasible.mockReturnValue(true)
    mocks.hostCapabilitiesFrom.mockReturnValue(['structured-agent-session'])
    mocks.adoptingAgentOnHost.mockImplementation(async (agent: string) => agent)
    mocks.adoptAgentSessionLaunchVerdict.mockImplementation((verdict: unknown) => verdict)
    mocks.isWebRuntimeSessionActive.mockReturnValue(false)
  })

  describe('resolveEmptyCliToChatTarget', () => {
    it('resolves an empty CLI agent from live agentStatusByPaneKey', () => {
      const state = makeState({ liveStatus: { agentType: 'antigravity' } })
      expect(
        resolveEmptyCliToChatTarget(state, emptyStatuses, {
          tab: { id: TAB_ID, worktreeId: WORKTREE_ID },
          paneKey: PANE_KEY
        })
      ).toEqual({
        tabId: TAB_ID,
        workspaceId: WORKTREE_ID,
        paneKey: PANE_KEY,
        agent: 'antigravity',
        executionHostId: 'local'
      })
    })

    it('falls back to tab.launchAgent when agentLaunchPane matches and has not failed', () => {
      const state = makeState({
        tab: makeTab({
          launchAgent: 'claude',
          agentLaunchPane: { leafId: LEAF_ID }
        })
      })
      expect(
        resolveEmptyCliToChatTarget(state, emptyStatuses, {
          tab: { id: TAB_ID, worktreeId: WORKTREE_ID },
          paneKey: PANE_KEY
        })
      ).toEqual({
        tabId: TAB_ID,
        workspaceId: WORKTREE_ID,
        paneKey: PANE_KEY,
        agent: 'claude',
        executionHostId: 'local'
      })
    })

    it('returns null when agentLaunchPane failed with not-started or belongs to another leaf', () => {
      const failedState = makeState({
        tab: makeTab({
          launchAgent: 'claude',
          agentLaunchPane: { leafId: LEAF_ID, outcome: { kind: 'not-started', code: 'missing' } }
        })
      })
      expect(
        resolveEmptyCliToChatTarget(failedState, emptyStatuses, {
          tab: { id: TAB_ID, worktreeId: WORKTREE_ID },
          paneKey: PANE_KEY
        })
      ).toBeNull()

      const otherLeafState = makeState({
        tab: makeTab({
          launchAgent: 'claude',
          agentLaunchPane: { leafId: '22222222-2222-4222-8222-222222222222' }
        })
      })
      expect(
        resolveEmptyCliToChatTarget(otherLeafState, emptyStatuses, {
          tab: { id: TAB_ID, worktreeId: WORKTREE_ID },
          paneKey: PANE_KEY
        })
      ).toBeNull()
    })

    it('defers to upstream resume path when providerSession.id already exists', () => {
      mocks.resolveCliChatResumeSource.mockReturnValue({
        tabId: TAB_ID,
        workspaceId: WORKTREE_ID,
        paneKey: PANE_KEY,
        agent: 'antigravity',
        providerSessionId: 'conv-1',
        executionHostId: 'local'
      })
      const state = makeState({ liveStatus: { agentType: 'antigravity' } })
      expect(
        resolveEmptyCliToChatTarget(state, emptyStatuses, {
          tab: { id: TAB_ID, worktreeId: WORKTREE_ID },
          paneKey: PANE_KEY
        })
      ).toBeNull()
    })

    it('returns null when pane already has a last recorded conversation even if offer is null', () => {
      mocks.resolvePaneLastAgentConversation.mockReturnValue({
        tabId: TAB_ID,
        worktreeId: WORKTREE_ID,
        paneKey: PANE_KEY,
        agent: 'codex',
        providerSession: { id: 'conv-2' },
        executionHostId: 'local'
      })
      const state = makeState({ liveStatus: { agentType: 'codex' } })
      expect(
        resolveEmptyCliToChatTarget(state, emptyStatuses, {
          tab: { id: TAB_ID, worktreeId: WORKTREE_ID },
          paneKey: PANE_KEY
        })
      ).toBeNull()
    })

    it('returns null when structured launch is not feasible or host is unsupported', () => {
      const state = makeState({ liveStatus: { agentType: 'antigravity' } })
      mocks.structuredAgentSessionLaunchFeasible.mockReturnValue(false)
      expect(
        resolveEmptyCliToChatTarget(state, emptyStatuses, {
          tab: { id: TAB_ID, worktreeId: WORKTREE_ID },
          paneKey: PANE_KEY
        })
      ).toBeNull()

      mocks.structuredAgentSessionLaunchFeasible.mockReturnValue(true)
      mocks.getKnownExecutionHostIdForWorktree.mockReturnValue('ssh:box-1')
      expect(
        resolveEmptyCliToChatTarget(state, emptyStatuses, {
          tab: { id: TAB_ID, worktreeId: WORKTREE_ID },
          paneKey: PANE_KEY
        })
      ).toBeNull()

      mocks.getKnownExecutionHostIdForWorktree.mockReturnValue('runtime:unresolved-owner')
      expect(
        resolveEmptyCliToChatTarget(state, emptyStatuses, {
          tab: { id: TAB_ID, worktreeId: WORKTREE_ID },
          paneKey: PANE_KEY
        })
      ).toBeNull()
    })

    it('returns null for unattested/shared statuses or exited sleeping panes', () => {
      const unattested = makeState({ liveStatus: { agentType: 'claude', launchAttested: false } })
      expect(
        resolveEmptyCliToChatTarget(unattested, emptyStatuses, {
          tab: { id: TAB_ID, worktreeId: WORKTREE_ID },
          paneKey: PANE_KEY
        })
      ).toBeNull()

      const sleeping = makeState({
        tab: makeTab({ launchAgent: 'claude' }),
        sleepingSessions: { [PANE_KEY]: { tabId: TAB_ID, agent: 'claude' } }
      })
      expect(
        resolveEmptyCliToChatTarget(sleeping, emptyStatuses, {
          tab: { id: TAB_ID, worktreeId: WORKTREE_ID },
          paneKey: PANE_KEY
        })
      ).toBeNull()
    })
  })

  describe('runEmptyCliToChatSwitch', () => {
    const target: EmptyCliToChatTarget = {
      tabId: TAB_ID,
      workspaceId: WORKTREE_ID,
      paneKey: PANE_KEY,
      agent: 'antigravity',
      executionHostId: 'local'
    }

    it('opens a fresh structured-native-chat tab without resumeFrom and closes single-pane tab with captureRecentlyClosed: false', async () => {
      const closeTab = vi.fn()
      mocks.getState.mockReturnValue(makeState({ closeTab }))
      mocks.beginStructuredAgentSessionProvisionalLaunch.mockImplementation(
        (args: { onTabOpenSettled?: (tabId: string | null) => void }) => {
          queueMicrotask(() => args.onTabOpenSettled?.('chat-tab-1'))
          return { settlement: Promise.resolve({ kind: 'structured' }) }
        }
      )

      await runEmptyCliToChatSwitch(target)

      expect(mocks.adoptAgentSessionLaunchVerdict).toHaveBeenCalledWith(
        expect.objectContaining({
          route: 'structured-native-chat',
          agent: 'antigravity',
          worktreeId: WORKTREE_ID,
          executionHostId: 'local'
        })
      )
      const verdictArg = mocks.adoptAgentSessionLaunchVerdict.mock.calls[0]?.[0] as Record<
        string,
        unknown
      >
      expect(verdictArg.resumeFrom).toBeUndefined()
      expect(mocks.beginStructuredAgentSessionProvisionalLaunch).toHaveBeenCalledWith(
        expect.objectContaining({ afterTabId: TAB_ID })
      )
      expect(closeTab).toHaveBeenCalledWith(TAB_ID, {
        reason: 'user',
        captureRecentlyClosed: false,
        preserveWorktreeSelection: true
      })
      expect(mocks.closeMountedTerminalLeaf).not.toHaveBeenCalled()
      expect(isEmptyCliToChatPending(target)).toBe(false)
    })

    it('closes only the target leaf in a split tab instead of closing the whole tab', async () => {
      const closeTab = vi.fn()
      mocks.getState.mockReturnValue(
        makeState({
          closeTab,
          layout: {
            root: {
              type: 'split',
              direction: 'vertical',
              first: { type: 'leaf', leafId: LEAF_ID },
              second: { type: 'leaf', leafId: '22222222-2222-4222-8222-222222222222' }
            },
            activeLeafId: LEAF_ID,
            expandedLeafId: null
          }
        })
      )
      mocks.beginStructuredAgentSessionProvisionalLaunch.mockImplementation(
        (args: { onTabOpenSettled?: (tabId: string | null) => void }) => {
          queueMicrotask(() => args.onTabOpenSettled?.('chat-tab-2'))
          return { settlement: Promise.resolve({ kind: 'structured' }) }
        }
      )

      await runEmptyCliToChatSwitch(target)

      expect(mocks.closeMountedTerminalLeaf).toHaveBeenCalledWith(TAB_ID, LEAF_ID)
      expect(closeTab).not.toHaveBeenCalled()
    })

    it('ignores re-entrant clicks while in flight and releases the lock on settlement', async () => {
      const closeTab = vi.fn()
      mocks.getState.mockReturnValue(makeState({ closeTab }))
      let settleOpen: ((tabId: string | null) => void) | undefined
      mocks.beginStructuredAgentSessionProvisionalLaunch.mockImplementation(
        (args: { onTabOpenSettled?: (tabId: string | null) => void }) => {
          settleOpen = args.onTabOpenSettled
          return { settlement: Promise.resolve({ kind: 'structured' }) }
        }
      )

      const first = runEmptyCliToChatSwitch(target)
      await Promise.resolve()
      expect(isEmptyCliToChatPending(target)).toBe(true)

      await runEmptyCliToChatSwitch(target)
      expect(mocks.beginStructuredAgentSessionProvisionalLaunch).toHaveBeenCalledTimes(1)

      settleOpen?.(null)
      await first
      expect(closeTab).not.toHaveBeenCalled()
      expect(isEmptyCliToChatPending(target)).toBe(false)
    })

    it('closes paired web-runtime empty tabs via closeTerminalTab with captureRecentlyClosed: false', async () => {
      const closeTab = vi.fn()
      mocks.isWebRuntimeSessionActive.mockReturnValue(true)
      mocks.getState.mockReturnValue(makeState({ closeTab }))
      mocks.beginStructuredAgentSessionProvisionalLaunch.mockImplementation(
        (args: { onTabOpenSettled?: (tabId: string | null) => void }) => {
          queueMicrotask(() => args.onTabOpenSettled?.('chat-tab-3'))
          return { settlement: Promise.resolve({ kind: 'structured' }) }
        }
      )

      await runEmptyCliToChatSwitch({ ...target, executionHostId: 'runtime:env-1' })

      expect(mocks.closeTerminalTab).toHaveBeenCalledWith(TAB_ID, {
        reason: 'user',
        force: true,
        skipRunningProcessConfirm: true,
        captureRecentlyClosed: false,
        preserveWorktreeSelection: true
      })
      expect(closeTab).not.toHaveBeenCalled()
    })
  })
})
