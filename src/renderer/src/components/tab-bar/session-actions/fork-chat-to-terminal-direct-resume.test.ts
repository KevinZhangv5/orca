import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { chatPaneKey } from '../../../../../shared/agent-session/view/chat-pane-address'
import type { AgentStatusEntry } from '../../../../../shared/agent-status/contracts/agent-status-types'
import type { Tab, TabGroup } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import type { AppState } from '@/store/types'

const mocks = vi.hoisted(() => ({
  getState: vi.fn(),
  subscribe: vi.fn((_listener: (state: AppState) => void) => () => {}),
  resolveWorkspacePath: vi.fn((..._args: unknown[]) => '/repo/worktree' as string | null),
  getExecutionHostId: vi.fn((..._args: unknown[]) => LOCAL_EXECUTION_HOST_ID),
  readLaunchSettings: vi.fn(async (..._args: unknown[]) => ({})),
  captureForkOwner: vi.fn((..._args: unknown[]) => null),
  launchAiVaultSessionAndReveal: vi.fn(async (..._args: unknown[]) => 'term-new' as string | null),
  launchAgentInNewTabWithOutcome: vi.fn((..._args: unknown[]) => ({
    surface: { kind: 'local-terminal' as const, tabId: 'term-empty-new' },
    pasteDraftAfterLaunch: false
  })),
  findTabSessionHistoryRow: vi.fn((..._args: unknown[]) => null),
  lookupTabSessionHistoryRow: vi.fn(async (..._args: unknown[]) => null),
  readCachedList: vi.fn((..._args: unknown[]) => null),
  findReadOwner: vi.fn((..._args: unknown[]) => undefined as unknown),
  callStructuredAgentSession: vi.fn(async (..._args: unknown[]) => ({})),
  notifyFailure: vi.fn((..._args: unknown[]) => {}),
  resolveResumeHost: vi.fn((..._args: unknown[]) => ({
    platform: 'darwin' as const,
    codexHome: null,
    liveShell: 'posix' as const
  }))
}))

vi.mock('@/store/index', () => ({
  useAppStore: {
    getState: () => mocks.getState(),
    subscribe: (listener: (state: AppState) => void) => mocks.subscribe(listener)
  }
}))
vi.mock('../../right-sidebar/ai-vault/session-actions/ai-vault-session-launch-target', () => ({
  resolveAiVaultTargetWorkspacePath: (...args: unknown[]) => mocks.resolveWorkspacePath(...args)
}))
vi.mock('@/lib/agent-session/resume/history/ai-vault-resume-target', () => ({
  getAiVaultResumeWorkspaceExecutionHostId: (...args: unknown[]) =>
    mocks.getExecutionHostId(...args)
}))
vi.mock('@/lib/agent-session/resume/history/ai-vault-session-fork-startup', () => ({
  captureAiVaultCliForkOwner: (...args: unknown[]) => mocks.captureForkOwner(...args),
  conversationHostUnavailableError: () => new Error('host unavailable'),
  readAiVaultCliForkLaunchSettings: (...args: unknown[]) => mocks.readLaunchSettings(...args)
}))
vi.mock('@/lib/agent-session/resume/history/launch-ai-vault-session-and-reveal', () => ({
  launchAiVaultSessionAndReveal: (...args: unknown[]) =>
    mocks.launchAiVaultSessionAndReveal(...args)
}))
vi.mock('@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab', () => ({
  launchAgentInNewTabWithOutcome: (...args: unknown[]) =>
    mocks.launchAgentInNewTabWithOutcome(...args)
}))
vi.mock('./tab-session-history-switch', () => ({
  findTabSessionHistoryRow: (...args: unknown[]) => mocks.findTabSessionHistoryRow(...args),
  lookupTabSessionHistoryRow: (...args: unknown[]) => mocks.lookupTabSessionHistoryRow(...args)
}))
vi.mock('../../right-sidebar/ai-vault/scanning/ai-vault-session-list-request', () => ({
  readCachedAiVaultSessionList: (...args: unknown[]) => mocks.readCachedList(...args)
}))
vi.mock(
  '@/components/native-chat/session/structured/read/structured-agent-session-read-owner-registry',
  () => ({
    findStructuredAgentSessionReadOwner: (...args: unknown[]) => mocks.findReadOwner(...args)
  })
)
vi.mock('@/runtime/native-chat/requests/structured-agent-session-call', () => ({
  callStructuredAgentSession: (...args: unknown[]) => mocks.callStructuredAgentSession(...args)
}))
vi.mock('../../right-sidebar/ai-vault/session-actions/ai-vault-session-launch-feedback', () => ({
  notifyAiVaultSessionPreparationFailure: (...args: unknown[]) => mocks.notifyFailure(...args)
}))
vi.mock('@/lib/agent-session/resume/history/ai-vault-resume-command', () => ({
  resolveAiVaultResumeHost: (...args: unknown[]) => mocks.resolveResumeHost(...args)
}))
vi.mock('@/runtime/rpc/environment-revisions/runtime-environment-revision', () => ({
  onRuntimeEnvironmentsRetired: () => () => {},
  onRuntimeEnvironmentRevisionsChanged: () => () => {}
}))
vi.mock('../../right-sidebar/ai-vault/scanning/ai-vault-panel-session-list-request', () => ({
  resolveAiVaultPanelSessionListRequest: (_state: unknown, workspaceId: string) => ({
    executionHostScope: LOCAL_EXECUTION_HOST_ID,
    workspaceId,
    scopePaths: ['/repo/worktree']
  })
}))

import {
  buildDirectResumeStartup,
  canDirectResumeChatInTerminal,
  collectMatchingChatTabIds,
  computeTabReorderToIndex,
  isDirectResumeChatPending,
  resolveDirectResumeChatIdentity,
  runDirectResumeChatInTerminal
} from './fork-chat-to-terminal-direct-resume'

function makeChatTab(
  id: string,
  entityId: string,
  worktreeId = 'wt-1',
  executionHostId: ExecutionHostId = LOCAL_EXECUTION_HOST_ID
): Tab {
  return {
    id,
    worktreeId,
    groupId: 'group-1',
    contentType: 'agent-session',
    entityId,
    executionHostId,
    label: id,
    customLabel: null,
    color: null,
    isPreview: false,
    isPinned: false,
    sortOrder: 0,
    createdAt: 1
  }
}

function makeTerminalTab(id: string, worktreeId = 'wt-1'): Tab {
  return {
    id,
    worktreeId,
    groupId: 'group-1',
    contentType: 'terminal',
    entityId: id,
    label: id,
    customLabel: null,
    color: null,
    isPreview: false,
    isPinned: false,
    sortOrder: 0,
    createdAt: 1
  }
}

describe('fork-chat-to-terminal-direct-resume', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.resolveWorkspacePath.mockReturnValue('/repo/worktree')
    mocks.getExecutionHostId.mockReturnValue(LOCAL_EXECUTION_HOST_ID)
    mocks.readLaunchSettings.mockResolvedValue({})
    mocks.captureForkOwner.mockReturnValue(null)
    mocks.launchAiVaultSessionAndReveal.mockResolvedValue('term-new')
    mocks.launchAgentInNewTabWithOutcome.mockReturnValue({
      surface: { kind: 'local-terminal', tabId: 'term-empty-new' },
      pasteDraftAfterLaunch: false
    })
    mocks.findTabSessionHistoryRow.mockReturnValue(null)
    mocks.lookupTabSessionHistoryRow.mockResolvedValue(null)
    mocks.readCachedList.mockReturnValue(null)
    mocks.findReadOwner.mockReturnValue(undefined)
    mocks.callStructuredAgentSession.mockResolvedValue({})
  })

  it('allows every resumable TUI agent regardless of fork support and resolves identity', () => {
    expect(canDirectResumeChatInTerminal('antigravity')).toBe(true)
    expect(canDirectResumeChatInTerminal('claude')).toBe(true)
    expect(canDirectResumeChatInTerminal('codex')).toBe(true)
    expect(canDirectResumeChatInTerminal('gemini')).toBe(true)
    expect(canDirectResumeChatInTerminal('opencode')).toBe(true)
    expect(canDirectResumeChatInTerminal('hermes')).toBe(true)
    expect(canDirectResumeChatInTerminal(undefined)).toBe(false)
    expect(canDirectResumeChatInTerminal('openclaw')).toBe(false)

    const fakeState = {} as AppState
    expect(
      resolveDirectResumeChatIdentity(fakeState, {
        tab: { id: 'chat-1', worktreeId: 'wt-1' },
        nativeChat: { sessionId: 'sess-agy', agent: 'antigravity' }
      })
    ).toEqual({
      workspaceId: 'wt-1',
      sessionId: 'sess-agy',
      executionHostScope: LOCAL_EXECUTION_HOST_ID
    })

    mocks.resolveWorkspacePath.mockReturnValueOnce(null)
    expect(
      resolveDirectResumeChatIdentity(fakeState, {
        tab: { id: 'chat-1', worktreeId: 'wt-1' },
        nativeChat: { sessionId: 'sess-agy', agent: 'antigravity' }
      })
    ).toBeNull()
  })

  it('builds non-forking direct resume startup commands for antigravity, claude, codex, and gemini', () => {
    const fakeState = { settings: {} } as unknown as AppState

    const agy = buildDirectResumeStartup({
      state: fakeState,
      worktreeId: 'wt-1',
      session: {
        agent: 'antigravity',
        sessionId: 'conv-agy-123',
        cwd: '/repo/worktree',
        codexHome: null
      },
      settings: {}
    })
    expect(agy.command).toContain('agy')
    expect(agy.command).toContain('--conversation')
    expect(agy.command).toContain('conv-agy-123')
    expect(agy.providerSession).toEqual({ key: 'conversation_id', id: 'conv-agy-123' })

    const claude = buildDirectResumeStartup({
      state: fakeState,
      worktreeId: 'wt-1',
      session: {
        agent: 'claude',
        sessionId: 'claude-sess-1',
        cwd: '/repo/worktree',
        codexHome: null
      },
      settings: {}
    })
    expect(claude.command).toContain('--resume')
    expect(claude.command).toContain('claude-sess-1')
    expect(claude.command).not.toContain('--fork-session')

    const codex = buildDirectResumeStartup({
      state: fakeState,
      worktreeId: 'wt-1',
      session: {
        agent: 'codex',
        sessionId: 'codex-sess-1',
        cwd: '/repo/worktree',
        codexHome: null
      },
      settings: {}
    })
    expect(codex.command).toContain('codex')
    expect(codex.command).toContain('resume')
    expect(codex.command).toContain('codex-sess-1')
    expect(codex.command).not.toContain('fork')

    const gemini = buildDirectResumeStartup({
      state: fakeState,
      worktreeId: 'wt-1',
      session: {
        agent: 'gemini',
        sessionId: 'gemini-sess-1',
        cwd: '/repo/worktree',
        codexHome: null
      },
      settings: {}
    })
    expect(gemini.command).toContain('gemini')
    expect(gemini.command).toContain('--resume')
    expect(gemini.command).toContain('gemini-sess-1')
  })

  it('collects duplicate chat tabs sharing sessionId or providerSessionId on the same host', () => {
    const tabs = [
      makeTerminalTab('term-0'),
      makeChatTab('chat-1', 'sess-a'),
      makeChatTab('chat-2', 'sess-a'),
      makeChatTab('chat-3', 'sess-b'),
      makeChatTab('chat-other-host', 'sess-a', 'wt-1', 'runtime:env-2'),
      makeChatTab('chat-unrelated', 'sess-c')
    ]
    const statuses = new Map<string, Pick<AgentStatusEntry, 'providerSession'>>([
      [chatPaneKey('sess-a'), { providerSession: { key: 'conversation_id', id: 'prov-1' } }],
      [chatPaneKey('sess-b'), { providerSession: { key: 'conversation_id', id: 'prov-1' } }],
      [chatPaneKey('sess-c'), { providerSession: { key: 'conversation_id', id: 'prov-9' } }]
    ])

    expect(
      collectMatchingChatTabIds({
        tabs,
        agentStatusByPaneKey: statuses,
        sourceTabId: 'chat-1',
        sessionId: 'sess-a',
        providerSessionId: 'prov-1',
        executionHostId: LOCAL_EXECUTION_HOST_ID
      })
    ).toEqual(['chat-1', 'chat-2', 'chat-3'])
    expect(computeTabReorderToIndex(['t0', 't2', 'term-new'], 'term-new', 1)).toEqual([
      't0',
      'term-new',
      't2'
    ])
    expect(computeTabReorderToIndex(['t0', 'term-new', 't2'], 'term-new', 1)).toBeNull()
  })

  it('stops streaming, closes earlier/later duplicate chat tabs with cleanup recordClose, resumes in place, and restores visual index', async () => {
    const closed: { id: string; opts: unknown }[] = []
    const reordered: { groupId: string; order: string[] }[] = []
    const group: TabGroup = {
      id: 'group-1',
      worktreeId: 'wt-1',
      activeTabId: 'chat-1',
      tabOrder: ['term-0', 'chat-dup', 'chat-1', 'term-2'],
      recentTabIds: []
    }
    const statusMap = new Map<string, Partial<AgentStatusEntry>>([
      [
        chatPaneKey('sess-agy'),
        { state: 'working', providerSession: { key: 'conversation_id', id: 'conv-agy-99' } }
      ]
    ])
    const state = {
      settings: {},
      unifiedTabsByWorktree: {
        'wt-1': [
          makeTerminalTab('term-0'),
          makeChatTab('chat-dup', 'sess-agy'),
          makeChatTab('chat-1', 'sess-agy'),
          makeTerminalTab('term-2')
        ]
      },
      groupsByWorktree: { 'wt-1': [group] },
      agentStatusByPaneKey: statusMap,
      closeUnifiedTab: (id: string, opts: unknown) => {
        closed.push({ id, opts })
        state.unifiedTabsByWorktree['wt-1'] = state.unifiedTabsByWorktree['wt-1'].filter(
          (t) => t.id !== id
        )
        group.tabOrder = group.tabOrder.filter((entry) => entry !== id)
        return { closedTabId: id, wasLastTab: false, worktreeId: 'wt-1' }
      },
      reorderUnifiedTabs: (groupId: string, order: string[]) => {
        reordered.push({ groupId, order })
        group.tabOrder = order
      }
    }
    mocks.getState.mockImplementation(() => state)
    mocks.findReadOwner.mockReturnValue({
      getSnapshot: () => ({
        state: { fence: 3, working: true },
        providerSession: { key: 'conversation_id', id: 'conv-agy-99' }
      })
    })
    mocks.callStructuredAgentSession.mockImplementation(async () => {
      statusMap.set(chatPaneKey('sess-agy'), {
        state: 'done',
        providerSession: { key: 'conversation_id', id: 'conv-agy-99' }
      })
      mocks.findReadOwner.mockReturnValue({
        getSnapshot: () => ({
          state: { fence: 3, working: false },
          providerSession: { key: 'conversation_id', id: 'conv-agy-99' }
        })
      })
      return {}
    })
    mocks.launchAiVaultSessionAndReveal.mockImplementation(async () => {
      group.tabOrder = [...group.tabOrder, 'term-new']
      return 'term-new'
    })

    await runDirectResumeChatInTerminal({
      tab: { id: 'chat-1', worktreeId: 'wt-1' },
      nativeChat: { sessionId: 'sess-agy', agent: 'antigravity' },
      agent: 'antigravity'
    })

    expect(mocks.callStructuredAgentSession).toHaveBeenCalledWith(
      { kind: 'local' },
      'agentSession.cancel',
      expect.objectContaining({
        envelope: expect.objectContaining({ sessionId: 'sess-agy', expectedRuntimeFence: 3 })
      }),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(closed).toEqual([
      { id: 'chat-1', opts: { recordClose: 'cleanup', preserveWorktreeSelection: true } },
      { id: 'chat-dup', opts: { recordClose: 'cleanup', preserveWorktreeSelection: true } }
    ])
    expect(mocks.launchAiVaultSessionAndReveal).toHaveBeenCalledWith(
      expect.objectContaining({
        agent: 'antigravity',
        worktreeId: 'wt-1',
        targetGroupId: 'group-1',
        command: expect.stringContaining('--conversation')
      }),
      expect.any(Function)
    )
    expect(reordered).toEqual([{ groupId: 'group-1', order: ['term-0', 'term-new', 'term-2'] }])
    expect(mocks.notifyFailure).not.toHaveBeenCalled()
  })

  it('falls back to opening a fresh terminal without error when chat has no providerSessionId', async () => {
    const closed: { id: string; opts: unknown }[] = []
    const group: TabGroup = {
      id: 'group-1',
      worktreeId: 'wt-1',
      activeTabId: 'chat-empty',
      tabOrder: ['term-0', 'chat-empty', 'term-2'],
      recentTabIds: []
    }
    const reordered: string[][] = []
    const state = {
      settings: {},
      unifiedTabsByWorktree: {
        'wt-1': [
          makeTerminalTab('term-0'),
          makeChatTab('chat-empty', 'sess-empty'),
          makeTerminalTab('term-2')
        ]
      },
      groupsByWorktree: { 'wt-1': [group] },
      agentStatusByPaneKey: new Map(),
      closeUnifiedTab: (id: string, opts: unknown) => {
        closed.push({ id, opts })
        state.unifiedTabsByWorktree['wt-1'] = state.unifiedTabsByWorktree['wt-1'].filter(
          (t) => t.id !== id
        )
        group.tabOrder = group.tabOrder.filter((entry) => entry !== id)
        return { closedTabId: id, wasLastTab: false, worktreeId: 'wt-1' }
      },
      reorderUnifiedTabs: (_groupId: string, order: string[]) => {
        reordered.push(order)
        group.tabOrder = order
      }
    }
    mocks.getState.mockImplementation(() => state)
    mocks.launchAgentInNewTabWithOutcome.mockImplementation(() => {
      group.tabOrder = [...group.tabOrder, 'term-empty-new']
      return {
        surface: { kind: 'local-terminal', tabId: 'term-empty-new' },
        pasteDraftAfterLaunch: false
      }
    })

    await runDirectResumeChatInTerminal({
      tab: { id: 'chat-empty', worktreeId: 'wt-1' },
      nativeChat: { sessionId: 'sess-empty', agent: 'antigravity' },
      agent: 'antigravity'
    })

    expect(closed).toEqual([
      { id: 'chat-empty', opts: { recordClose: 'cleanup', preserveWorktreeSelection: true } }
    ])
    expect(mocks.launchAiVaultSessionAndReveal).not.toHaveBeenCalled()
    expect(mocks.launchAgentInNewTabWithOutcome).toHaveBeenCalledWith(
      expect.objectContaining({
        agent: 'antigravity',
        worktreeId: 'wt-1',
        requestedSurface: 'terminal',
        groupId: 'group-1',
        initialCwd: '/repo/worktree'
      })
    )
    expect(reordered).toEqual([['term-0', 'term-empty-new', 'term-2']])
    expect(mocks.notifyFailure).not.toHaveBeenCalled()
  })

  it('prevents re-entrant concurrent runs for the same session via pending lock', async () => {
    let releaseSettings!: () => void
    mocks.readLaunchSettings.mockImplementation(
      () =>
        new Promise((resolve) => {
          releaseSettings = () => resolve({})
        })
    )
    const group: TabGroup = {
      id: 'group-1',
      worktreeId: 'wt-1',
      activeTabId: 'chat-1',
      tabOrder: ['chat-1'],
      recentTabIds: []
    }
    const state = {
      settings: {},
      unifiedTabsByWorktree: { 'wt-1': [makeChatTab('chat-1', 'sess-lock')] },
      groupsByWorktree: { 'wt-1': [group] },
      agentStatusByPaneKey: new Map([
        [
          chatPaneKey('sess-lock'),
          { state: 'done', providerSession: { key: 'session_id', id: 'claude-lock-1' } }
        ]
      ]),
      closeUnifiedTab: vi.fn(),
      reorderUnifiedTabs: vi.fn()
    }
    mocks.getState.mockImplementation(() => state)

    const first = runDirectResumeChatInTerminal({
      tab: { id: 'chat-1', worktreeId: 'wt-1' },
      nativeChat: { sessionId: 'sess-lock', agent: 'claude' },
      agent: 'claude'
    })
    expect(
      isDirectResumeChatPending({
        executionHostScope: LOCAL_EXECUTION_HOST_ID,
        sessionId: 'sess-lock'
      })
    ).toBe(true)

    await runDirectResumeChatInTerminal({
      tab: { id: 'chat-1', worktreeId: 'wt-1' },
      nativeChat: { sessionId: 'sess-lock', agent: 'claude' },
      agent: 'claude'
    })
    expect(mocks.readLaunchSettings).toHaveBeenCalledTimes(1)

    releaseSettings()
    await first

    expect(
      isDirectResumeChatPending({
        executionHostScope: LOCAL_EXECUTION_HOST_ID,
        sessionId: 'sess-lock'
      })
    ).toBe(false)
    expect(mocks.launchAiVaultSessionAndReveal).toHaveBeenCalledTimes(1)
  })
})
