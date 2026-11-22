import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../shared/orca-profiles/constants'
import { useAppStore } from '@/store'
import type * as admission from '@/lib/agent-session/structured-agent-session-busy'
import type * as draftLoad from '@/components/native-chat/drafts/native-chat-composer-draft-load'
import type * as attachments from '@/components/native-chat/attachments/chips/native-chat-pending-attachment-cache'
import type * as terminalActions from '@/components/terminal/tab-lifecycle/terminal-tab-actions'
import type * as rpcClient from '@/runtime/rpc/calls/runtime-rpc-call'
import { replaceRuntimeEnvironmentRevisions } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import { createCompatibleRuntimeStatusResponse } from '@/runtime/rpc/testing/runtime-compatibility-test-fixture'
import type { Tab } from '../../../shared/workspace-layout/tab-groups/tab-types'
import type { AgentStatusEntry } from '../../../shared/agent-status/contracts/agent-status-types'
import type { SleepingAgentSessionRecord } from '../../../shared/agent-session/lifecycle/agent-session-resume'
import type { Repo } from '../../../shared/repository/repo-types'
import type { TerminalTab } from '../../../shared/workspace-layout/terminal-tab-types'
import { toAppSshPtyId } from '../../../shared/remote-runtime/ssh/ssh-pty-id'
import { structuredAgentSessionPaneKey } from '../../../shared/agent-session/view/structured-agent-session-projection'
import { DEFAULT_STALE_AGENT_TAB_CLOSE_DAYS } from '../../../shared/stale-agent-tab-close-days'
import { DAY_MS } from './stale-agent-tab-policy'
import { closeStaleStructuredAgentTab } from './stale-structured-agent-tab'
import { closeStaleTerminalAgentTab } from './stale-terminal-agent-tab'
import {
  observeHibernationPtyBindings,
  resetHibernationPaneAgeForTests
} from './agent-session/hibernation/agent-hibernation-pane-age'
import { hydrateDrivers } from './pane-manager/mobile-driver-state'
import {
  recordAgentHibernationPaneOutput,
  resetAgentHibernationOutputActivityForTests
} from './agent-session/hibernation/agent-hibernation-output-activity'
import { acceptedAgentStatuses } from '@/store/slices/agent-status/status-ownership/accepted-agent-statuses'

const mocks = vi.hoisted(() => ({
  admit: vi.fn<typeof admission.admitStructuredAgentSession>(),
  readDrafts: vi.fn(() => true),
  hasUserContent: vi.fn(() => false),
  closeTerminal: vi.fn(),
  rpc: vi.fn()
}))

vi.mock('@/lib/agent-session/structured-agent-session-busy', () => ({
  admitStructuredAgentSession: mocks.admit
}))
vi.mock('@/components/native-chat/drafts/native-chat-composer-draft-load', async (load) => ({
  ...(await load<typeof draftLoad>()),
  hasLoadedNativeChatComposerDrafts: mocks.readDrafts
}))
vi.mock(
  '@/components/native-chat/attachments/chips/native-chat-pending-attachment-cache',
  async (load) => ({
    ...(await load<typeof attachments>()),
    nativeChatComposerHasUserContent: mocks.hasUserContent
  })
)
vi.mock('@/components/terminal/tab-lifecycle/terminal-tab-actions', () => ({
  closeTerminalTab: mocks.closeTerminal
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (load) => ({
  ...(await load<typeof rpcClient>()),
  callRuntimeRpc: mocks.rpc
}))

const { closeTerminalTab: closeActualTerminalTab } = await vi.importActual<typeof terminalActions>(
  '@/components/terminal/tab-lifecycle/terminal-tab-actions'
)

const WORKTREE = 'repo::/workspace'
const NOW = Date.UTC(2026, 10, 18)
const OLD = NOW - DEFAULT_STALE_AGENT_TAB_CLOSE_DAYS * DAY_MS
const LEAF_ID = '11111111-1111-4111-8111-111111111111'
const PTY_ID = 'pty-synthetic'
const TAB_ID = 'terminal-test'
const PANE = `${TAB_ID}:${LEAF_ID}`
const ADMISSION_SIGNAL = new AbortController().signal
const HOST_REPO: Repo = {
  id: 'repo',
  path: '/workspace',
  displayName: 'Test repo',
  badgeColor: '#888888',
  addedAt: OLD
}

const TERMINAL: Tab = {
  id: TAB_ID,
  entityId: TAB_ID,
  worktreeId: WORKTREE,
  executionHostId: 'local',
  groupId: 'test',
  contentType: 'terminal',
  label: 'Agent',
  customLabel: null,
  color: null,
  sortOrder: 0,
  createdAt: OLD
}
const CHAT: Tab = {
  ...TERMINAL,
  id: 'agent-session:test-session',
  entityId: 'test-session',
  contentType: 'agent-session'
}
const CHAT_PANE = structuredAgentSessionPaneKey(CHAT.id, CHAT.entityId)
const NEIGHBOR: Tab = {
  ...TERMINAL,
  id: 'test-shell',
  entityId: 'test-shell',
  label: 'Shell'
}
const COMPLETE: AgentStatusEntry = {
  paneKey: PANE,
  worktreeId: WORKTREE,
  tabId: TAB_ID,
  state: 'done',
  prompt: 'Test',
  agentType: 'claude',
  providerSession: { key: 'session_id', id: 'provider-test-session' },
  updatedAt: OLD,
  stateStartedAt: OLD,
  stateHistory: []
}
const SLEEPING: SleepingAgentSessionRecord = {
  paneKey: PANE,
  worktreeId: WORKTREE,
  tabId: TAB_ID,
  agent: 'claude',
  providerSession: { key: 'session_id', id: 'provider-test-session' },
  prompt: 'Test',
  state: 'done',
  capturedAt: NOW - 8_000,
  updatedAt: OLD,
  origin: 'worktree-sleep'
}
const TERMINAL_ROW: TerminalTab = {
  id: TAB_ID,
  ptyId: null,
  worktreeId: WORKTREE,
  title: 'Test',
  customTitle: null,
  color: null,
  sortOrder: 0,
  createdAt: OLD
}
const shutdown = vi.fn()
const closeChat = vi.fn()
let controller: AbortController

function installChat(overrides?: Partial<AgentStatusEntry>): void {
  useAppStore.setState({
    unifiedTabsByWorktree: { [WORKTREE]: [CHAT, NEIGHBOR] },
    agentStatusByPaneKey: acceptedAgentStatuses([
      [
        CHAT_PANE,
        {
          ...COMPLETE,
          paneKey: CHAT_PANE,
          tabId: CHAT.id,
          ...overrides
        }
      ]
    ])
  })
}

function installTerminal(live = false): void {
  useAppStore.setState({
    unifiedTabsByWorktree: { [WORKTREE]: [TERMINAL, NEIGHBOR] },
    tabsByWorktree: { [WORKTREE]: [{ ...TERMINAL_ROW, ptyId: live ? PTY_ID : null }] },
    ptyIdsByTabId: live ? { [TAB_ID]: [PTY_ID] } : {},
    terminalLayoutsByTabId: {
      [TAB_ID]: {
        root: { type: 'leaf', leafId: LEAF_ID },
        activeLeafId: LEAF_ID,
        expandedLeafId: null,
        ptyIdsByLeafId: { [LEAF_ID]: PTY_ID }
      }
    },
    ...(live
      ? { agentStatusByPaneKey: acceptedAgentStatuses([[PANE, COMPLETE]]) }
      : {
          sleepingAgentSessionsByPaneKey: { [PANE]: SLEEPING },
          agentStatusByPaneKey: acceptedAgentStatuses()
        })
  })
}

function admit(busy: boolean): void {
  mocks.admit.mockImplementation(async (_worktree, _tab, _intent, effect) => {
    await effect(busy, { current: () => true, busy: () => busy, signal: ADMISSION_SIGNAL })
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  vi.resetAllMocks()
  controller = new AbortController()
  mocks.readDrafts.mockReturnValue(true)
  mocks.hasUserContent.mockReturnValue(false)
  mocks.rpc.mockResolvedValue({
    terminals: [],
    totalCount: 0,
    truncated: false,
    hostScope: { hostIds: ['local'], omittedHostIds: [] }
  })
  admit(false)
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAppStore.setState({
    settings: { ...getDefaultSettings('/home'), staleAgentTabCloseDays: undefined },
    closeUnifiedTab: closeChat,
    shutdownCompletedAgentPaneForHibernation: shutdown,
    repos: [HOST_REPO],
    activeWorktreeId: null
  })
})

afterEach(() => {
  controller.abort()
  replaceRuntimeEnvironmentRevisions([])
  resetHibernationPaneAgeForTests()
  resetAgentHibernationOutputActivityForTests()
  hydrateDrivers([])
  vi.useRealTimers()
})

describe('stale native Agent tabs', () => {
  it('closes only the exact tab at 30 days and uses the original observation clock', async () => {
    installChat({ evidenceObservedAt: OLD, updatedAt: NOW })
    vi.setSystemTime(NOW - 1)
    await closeStaleStructuredAgentTab(CHAT, controller.signal)
    expect(mocks.admit).not.toHaveBeenCalled()
    vi.setSystemTime(NOW)
    await closeStaleStructuredAgentTab(CHAT, controller.signal)
    expect(closeChat).toHaveBeenCalledExactlyOnceWith(CHAT.id)
  })

  it.each([0, 7, 45])('honors a configured threshold of %i days', async (days) => {
    installChat()
    useAppStore.setState({
      settings: { ...getDefaultSettings('/home'), staleAgentTabCloseDays: days }
    })
    await closeStaleStructuredAgentTab(CHAT, controller.signal)
    expect(closeChat).toHaveBeenCalledTimes(days === 7 ? 1 : 0)
  })

  it.each([0, 90])('honors a policy change to %i days during admission', async (days) => {
    installChat()
    const wait = Promise.withResolvers<void>()
    mocks.admit.mockImplementation(async (_worktree, _tab, _intent, effect) => {
      await wait.promise
      await effect(false, { current: () => true, busy: () => false, signal: ADMISSION_SIGNAL })
    })
    const scan = closeStaleStructuredAgentTab(CHAT, controller.signal)
    useAppStore.setState({
      settings: { ...getDefaultSettings('/home'), staleAgentTabCloseDays: days }
    })
    wait.resolve()
    await scan
    expect(closeChat).not.toHaveBeenCalled()
  })

  it.each([
    'pinned',
    'visible',
    'recent focus',
    'draft',
    'draft storage unavailable',
    'working',
    'approval',
    'busy admission'
  ])('keeps a tab with %s', async (protection) => {
    installChat()
    switch (protection) {
      case 'pinned':
      case 'recent focus':
        useAppStore.setState({
          unifiedTabsByWorktree: {
            [WORKTREE]: [
              {
                ...CHAT,
                ...(protection === 'pinned' ? { isPinned: true } : { lastFocusedAt: NOW })
              }
            ]
          }
        })
        break
      case 'visible':
        useAppStore.setState({
          activeWorktreeId: WORKTREE,
          groupsByWorktree: {
            [WORKTREE]: [
              {
                id: CHAT.groupId,
                worktreeId: WORKTREE,
                activeTabId: CHAT.id,
                tabOrder: [CHAT.id]
              }
            ]
          }
        })
        break
      case 'draft':
        mocks.hasUserContent.mockReturnValue(true)
        break
      case 'draft storage unavailable':
        mocks.readDrafts.mockReturnValue(false)
        break
      case 'working':
        installChat({ state: 'working' })
        break
      case 'approval':
        installChat({ state: 'waiting' })
        break
      case 'busy admission':
        admit(true)
        break
    }
    await closeStaleStructuredAgentTab(CHAT, controller.signal)
    expect(closeChat).not.toHaveBeenCalled()
  })

  it.each(['pinned', 'visible', 'recent status', 'eligible'])(
    'checks the remote owner tab when it is %s',
    async (ownerState) => {
      installChat()
      const remote: Tab = { ...CHAT, executionHostId: 'runtime:fixture' }
      useAppStore.setState({
        unifiedTabsByWorktree: { [WORKTREE]: [remote] },
        runtimeStatusByEnvironmentId: new Map([
          ['fixture', { checkedAt: NOW, status: createCompatibleRuntimeStatusResponse().result }]
        ])
      })
      replaceRuntimeEnvironmentRevisions([{ id: 'fixture', createdAt: OLD, pairingRevision: 7 }])
      mocks.rpc.mockResolvedValue({
        tabs: [
          {
            type: 'agent-session',
            id: CHAT.id,
            sessionId: CHAT.entityId,
            isPinned: ownerState === 'pinned',
            isActive: ownerState === 'visible',
            chatStatus: { state: 'done', updatedAt: ownerState === 'recent status' ? NOW : OLD }
          }
        ]
      })
      await closeStaleStructuredAgentTab(remote, controller.signal)
      expect(mocks.rpc).toHaveBeenCalledWith(
        { kind: 'environment', environmentId: 'fixture' },
        'session.tabs.list',
        { worktree: `id:${WORKTREE}` },
        expect.objectContaining({
          expectedEnvironmentPairingRevision: 7,
          expectedEnvironmentRuntimeId: 'remote-runtime'
        })
      )
      if (ownerState === 'eligible') {
        expect(closeChat).toHaveBeenCalledExactlyOnceWith(CHAT.id)
      } else {
        expect(mocks.admit).not.toHaveBeenCalled()
      }
    }
  )

  it.each(['focus', 'owner', 'unmount'])(
    'rechecks %s during asynchronous admission',
    async (change) => {
      installChat()
      const wait = Promise.withResolvers<void>()
      mocks.admit.mockImplementation(async (_worktree, _tab, _intent, effect) => {
        await wait.promise
        await effect(false, { current: () => true, busy: () => false, signal: ADMISSION_SIGNAL })
      })
      const scan = closeStaleStructuredAgentTab(CHAT, controller.signal)
      if (change === 'unmount') {
        controller.abort()
      } else {
        useAppStore.setState({
          unifiedTabsByWorktree: {
            [WORKTREE]: [
              {
                ...CHAT,
                ...(change === 'owner'
                  ? { executionHostId: 'runtime:other' }
                  : { lastFocusedAt: NOW })
              }
            ]
          }
        })
      }
      wait.resolve()
      await scan
      expect(closeChat).not.toHaveBeenCalled()
    }
  )
})

describe('stale terminal Agent tabs', () => {
  it.each([0, 90])(
    'honors a policy change to %i days during liveness verification',
    async (days) => {
      installTerminal()
      const wait = Promise.withResolvers<unknown>()
      mocks.rpc.mockReturnValueOnce(wait.promise)
      const scan = closeStaleTerminalAgentTab(TERMINAL, {}, controller.signal)
      expect(mocks.rpc).toHaveBeenCalledOnce()
      useAppStore.setState({
        settings: { ...getDefaultSettings('/home'), staleAgentTabCloseDays: days }
      })
      wait.resolve({ terminals: [], hostScope: { hostIds: ['local'], omittedHostIds: [] } })
      await scan
      expect(mocks.closeTerminal).not.toHaveBeenCalled()
    }
  )

  it('closes a restored, completed sleeper at the threshold using the saved activity clock', async () => {
    installTerminal()
    vi.setSystemTime(NOW - 1)
    await closeStaleTerminalAgentTab(TERMINAL, {}, controller.signal)
    expect(mocks.rpc).not.toHaveBeenCalled()
    vi.setSystemTime(NOW)
    await closeStaleTerminalAgentTab(TERMINAL, {}, controller.signal)
    expect(mocks.rpc).toHaveBeenCalledTimes(1)
    expect(mocks.closeTerminal).toHaveBeenCalledExactlyOnceWith(TAB_ID, {
      reason: 'cleanup',
      rejectPinned: true,
      localPtyTeardownOwnedExternally: true
    })
    expect(useAppStore.getState().unifiedTabsByWorktree[WORKTREE]).toContain(NEIGHBOR)
  })

  it.each(['split', 'unverified host', 'live PTY', 'reconnecting', 'missing record'])(
    'keeps a sleeping candidate with %s',
    async (reason) => {
      installTerminal()
      switch (reason) {
        case 'split':
          useAppStore.setState({
            terminalLayoutsByTabId: {
              [TAB_ID]: {
                root: {
                  type: 'split',
                  direction: 'horizontal',
                  first: { type: 'leaf', leafId: LEAF_ID },
                  second: { type: 'leaf', leafId: '11111111-1111-4111-8111-111111111112' }
                },
                activeLeafId: LEAF_ID,
                expandedLeafId: null
              }
            }
          })
          break
        case 'unverified host':
          mocks.rpc.mockResolvedValue({ terminals: [], totalCount: 0, truncated: false })
          break
        case 'live PTY':
          mocks.rpc.mockResolvedValue({
            terminals: [{ recordedPaneKey: PANE, ptyId: PTY_ID }],
            totalCount: 1,
            truncated: false,
            hostScope: { hostIds: ['local'], omittedHostIds: [] }
          })
          break
        case 'reconnecting':
          useAppStore.setState({ pendingReconnectTabByWorktree: { [WORKTREE]: [TAB_ID] } })
          break
        case 'missing record':
          useAppStore.setState({ sleepingAgentSessionsByPaneKey: {} })
          break
      }
      await closeStaleTerminalAgentTab(TERMINAL, {}, controller.signal)
      expect(mocks.closeTerminal).not.toHaveBeenCalled()
      expect(shutdown).not.toHaveBeenCalled()
    }
  )

  it('preserves paired terminal mirrors without contacting or shutting down the owner', async () => {
    installTerminal(true)
    const remote: Tab = { ...TERMINAL, executionHostId: 'runtime:fixture' }
    useAppStore.setState({
      repos: [{ ...HOST_REPO, executionHostId: 'runtime:fixture' }],
      unifiedTabsByWorktree: { [WORKTREE]: [remote, NEIGHBOR] }
    })
    await closeStaleTerminalAgentTab(remote, {}, controller.signal)
    expect(mocks.rpc).not.toHaveBeenCalled()
    expect(shutdown).not.toHaveBeenCalled()
    expect(mocks.closeTerminal).not.toHaveBeenCalled()
  })

  it.each([true, false])('requires direct SSH owner coverage: %s', async (covered) => {
    installTerminal()
    const remote: Tab = { ...TERMINAL, executionHostId: 'ssh:fixture' }
    const layout = useAppStore.getState().terminalLayoutsByTabId[TAB_ID]
    useAppStore.setState({
      repos: [{ ...HOST_REPO, connectionId: 'fixture' }],
      unifiedTabsByWorktree: { [WORKTREE]: [remote] },
      sleepingAgentSessionsByPaneKey: { [PANE]: { ...SLEEPING, connectionId: 'fixture' } },
      terminalLayoutsByTabId: {
        [TAB_ID]: { ...layout, ptyIdsByLeafId: { [LEAF_ID]: toAppSshPtyId('fixture', PTY_ID) } }
      },
      sshConnectionStates: new Map([
        ['fixture', { targetId: 'fixture', status: 'connected', error: null, reconnectAttempt: 0 }]
      ])
    })
    mocks.rpc.mockResolvedValue({
      terminals: [],
      totalCount: 0,
      truncated: false,
      hostScope: { hostIds: [covered ? 'ssh:fixture' : 'local'], omittedHostIds: [] }
    })
    await closeStaleTerminalAgentTab(remote, {}, controller.signal)
    expect(mocks.rpc).toHaveBeenCalledTimes(1)
    expect(mocks.closeTerminal).toHaveBeenCalledTimes(covered ? 1 : 0)
  })

  it('runs the real single-tab close lifecycle without killing PTYs again or removing adjacent tabs', async () => {
    installTerminal()

    const ptyKill = vi.fn()
    const commit = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('window', {
      api: { pty: { kill: ptyKill }, session: { closeTerminalSurface: commit } }
    })
    mocks.closeTerminal.mockImplementation(closeActualTerminalTab)
    useAppStore.setState({
      closeUnifiedTab: useAppStore.getInitialState().closeUnifiedTab
    })
    try {
      await closeStaleTerminalAgentTab(TERMINAL, {}, controller.signal)
      expect(useAppStore.getState().unifiedTabsByWorktree[WORKTREE]).toEqual([NEIGHBOR])
      expect(commit).toHaveBeenCalledExactlyOnceWith({
        worktreeId: WORKTREE,
        target: { kind: 'tab', tabId: TAB_ID },
        reason: 'cleanup'
      })
      expect(ptyKill).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('keeps the terminal if its binding changes while probing the owner', async () => {
    installTerminal()
    const wait = Promise.withResolvers<unknown>()
    mocks.rpc.mockReturnValue(wait.promise)
    const scan = closeStaleTerminalAgentTab(TERMINAL, {}, controller.signal)
    await Promise.resolve()
    useAppStore.setState({ ptyIdsByTabId: { [TAB_ID]: ['replacement'] } })
    wait.resolve({
      terminals: [],
      totalCount: 0,
      truncated: false,
      hostScope: { hostIds: ['local'] }
    })
    await scan
    expect(mocks.closeTerminal).not.toHaveBeenCalled()
  })

  it('requires two stable observations and exact hibernation before closing a live pane', async () => {
    installTerminal(true)
    const state = useAppStore.getState()
    observeHibernationPtyBindings({
      tabsByWorktree: state.tabsByWorktree,
      terminalLayoutsByTabId: state.terminalLayoutsByTabId,
      now: NOW - 120_000,
      idleMs: 60_000
    })
    shutdown.mockImplementation(async () => installTerminal())
    const first = await closeStaleTerminalAgentTab(TERMINAL, {}, controller.signal)
    expect(shutdown).not.toHaveBeenCalled()
    recordAgentHibernationPaneOutput(PANE)
    const afterOutput = await closeStaleTerminalAgentTab(TERMINAL, first, controller.signal)
    expect(shutdown).not.toHaveBeenCalled()
    mocks.rpc.mockResolvedValueOnce({
      terminals: [{ tabId: TAB_ID, ptyId: PTY_ID, connected: true }],
      totalCount: 1,
      truncated: false,
      hostScope: { hostIds: ['local'], omittedHostIds: [] }
    })
    await closeStaleTerminalAgentTab(TERMINAL, afterOutput, controller.signal)
    expect(shutdown).toHaveBeenCalledExactlyOnceWith(WORKTREE, {
      paneKey: PANE,
      leafId: LEAF_ID,
      ptyId: PTY_ID,
      tabId: TAB_ID
    })
    expect(mocks.closeTerminal).toHaveBeenCalledTimes(1)
    expect(useAppStore.getState().sleepingAgentSessionsByPaneKey[PANE]?.providerSession).toEqual(
      SLEEPING.providerSession
    )
  })
})
