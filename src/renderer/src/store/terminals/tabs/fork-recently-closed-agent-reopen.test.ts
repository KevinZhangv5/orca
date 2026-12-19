import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppState } from '../../types'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { acceptedAgentStatuses } from '@/store/slices/agent-status/status-ownership/accepted-agent-statuses'
import {
  buildClosedAgentTerminalPendingStartup,
  captureClosedTerminalAgentMeta,
  clearClosedNativeChatWorktree,
  MAX_RECENT_CLOSED_AGENT_RECORDS,
  peekClosedNativeChatRecords,
  pushClosedNativeChatRecord,
  recordClosedNativeChatTab,
  remapClosedAgentTerminalMeta,
  renameClosedNativeChatWorktree,
  reopenClosedAgentTerminalSnapshot,
  reopenClosedNativeChatTab,
  resetClosedNativeChatRecords,
  syncClosedNativeChatWorktreeLifecycle
} from './fork-recently-closed-agent-reopen'
import type { ClosedTerminalTabSnapshot } from './recently-closed-terminal-tabs'

const WT = 'repo-1::/work/repo-a'

function minimalState(overrides: Partial<AppState> = {}): AppState {
  return {
    tabsByWorktree: {},
    unifiedTabsByWorktree: {},
    groupsByWorktree: {},
    tabBarOrderByWorktree: {},
    agentStatusByPaneKey: new Map(),
    sleepingAgentSessionsByPaneKey: {},
    agentConversationsByPaneKey: {},
    pendingStartupByTabId: {},
    recentlyClosedTabKindsByWorktree: {},
    settings: null,
    repos: [],
    worktreesByRepo: {},
    folderWorkspaces: [],
    projects: [],
    activeRepoId: null,
    activeWorktreeId: WT,
    ...overrides
  } as unknown as AppState
}

describe('fork-recently-closed-agent-reopen', () => {
  beforeEach(() => {
    resetClosedNativeChatRecords()
  })

  describe('captureClosedTerminalAgentMeta', () => {
    it('returns null for plain shell terminals', () => {
      const state = minimalState({
        tabsByWorktree: {
          [WT]: [{ id: 'tab-plain', startupCwd: '/work/repo-a' } as never]
        }
      })
      expect(captureClosedTerminalAgentMeta(state, WT, 'tab-plain')).toBeNull()
    })

    it('captures live agent status with providerSession and cwd', () => {
      const state = minimalState({
        tabsByWorktree: {
          [WT]: [{ id: 'tab-1', startupCwd: '/work/repo-a' } as never]
        },
        agentStatusByPaneKey: acceptedAgentStatuses([
          [
            'tab-1:leaf-1',
            {
              tabId: 'tab-1',
              paneKey: 'tab-1:leaf-1',
              agentType: 'claude',
              state: 'done',
              prompt: '',
              updatedAt: 1,
              stateStartedAt: 1,
              stateHistory: [],
              providerSession: {
                key: 'session_id',
                id: 'sess-claude-1',
                cwd: '/work/repo-a/sub'
              }
            }
          ]
        ]) as unknown as AppState['agentStatusByPaneKey']
      })
      expect(captureClosedTerminalAgentMeta(state, WT, 'tab-1')).toEqual({
        agent: 'claude',
        providerSession: {
          key: 'session_id',
          id: 'sess-claude-1',
          cwd: '/work/repo-a/sub'
        },
        cwd: '/work/repo-a/sub'
      })
    })

    it('captures sleeping agent session and falls back to tab.launchAgent for empty agent', () => {
      const sleepingState = minimalState({
        tabsByWorktree: {
          [WT]: [{ id: 'tab-sleep', startupCwd: '/work/repo-a' } as never]
        },
        sleepingAgentSessionsByPaneKey: {
          'tab-sleep:leaf-1': {
            paneKey: 'tab-sleep:leaf-1',
            tabId: 'tab-sleep',
            worktreeId: WT,
            agent: 'codex',
            providerSession: { key: 'session_id', id: 'sess-codex-1', cwd: '/work/repo-a' },
            prompt: '',
            state: 'done',
            capturedAt: 1,
            updatedAt: 1
          }
        }
      })
      expect(captureClosedTerminalAgentMeta(sleepingState, WT, 'tab-sleep')).toEqual({
        agent: 'codex',
        providerSession: { key: 'session_id', id: 'sess-codex-1', cwd: '/work/repo-a' },
        cwd: '/work/repo-a'
      })

      const emptyAgentState = minimalState({
        tabsByWorktree: {
          [WT]: [
            {
              id: 'tab-empty-agent',
              startupCwd: '/work/repo-a',
              launchAgent: 'claude'
            } as never
          ]
        }
      })
      expect(captureClosedTerminalAgentMeta(emptyAgentState, WT, 'tab-empty-agent')).toEqual({
        agent: 'claude',
        cwd: '/work/repo-a'
      })
    })
  })

  describe('buildClosedAgentTerminalPendingStartup & reopenClosedAgentTerminalSnapshot', () => {
    it('builds resume command for providerSession and default launch command for empty agent', () => {
      const state = minimalState()
      const resumed = buildClosedAgentTerminalPendingStartup(state, WT, {
        startupCwd: '/work/repo-a',
        agentMeta: {
          agent: 'claude',
          providerSession: { key: 'session_id', id: 'sess-123', cwd: '/work/repo-a/pkg' },
          cwd: '/work/repo-a/pkg'
        }
      })
      expect(resumed).not.toBeNull()
      expect(resumed?.command).toContain('--resume')
      expect(resumed?.command).toContain('sess-123')
      expect(resumed?.cwd).toBe('/work/repo-a/pkg')
      expect(resumed?.launchAgent).toBe('claude')
      expect(resumed?.resumeProviderSession?.id).toBe('sess-123')

      const emptyAgent = buildClosedAgentTerminalPendingStartup(state, WT, {
        startupCwd: '/work/repo-a',
        agentMeta: { agent: 'claude' }
      })
      expect(emptyAgent).not.toBeNull()
      expect(emptyAgent?.command).toContain('claude')
      expect(emptyAgent?.resumeProviderSession).toBeUndefined()
      expect(emptyAgent?.cwd).toBe('/work/repo-a')
    })

    it('reopens agent terminal with customTitle/color and degrades safely on error', () => {
      const createTab = vi.fn(() => ({ id: 'reopened-tab-1' }))
      const setTabCustomTitle = vi.fn()
      const setTabColor = vi.fn()
      const setActiveTabType = vi.fn()
      const state = minimalState({
        createTab: createTab as never,
        setTabCustomTitle: setTabCustomTitle as never,
        setTabColor: setTabColor as never,
        setActiveTabType: setActiveTabType as never
      })
      const snapshot: ClosedTerminalTabSnapshot = {
        startupCwd: '/work/repo-a',
        customTitle: 'My Agent',
        color: '#ff0000',
        agentMeta: {
          agent: 'codex',
          providerSession: { key: 'session_id', id: 'codex-42' }
        }
      }
      expect(reopenClosedAgentTerminalSnapshot(() => state, WT, snapshot)).toBe(true)
      expect(createTab).toHaveBeenCalledTimes(1)
      expect(setTabCustomTitle).toHaveBeenCalledWith('reopened-tab-1', 'My Agent')
      expect(setTabColor).toHaveBeenCalledWith('reopened-tab-1', '#ff0000')
      expect(setActiveTabType).toHaveBeenCalledWith('terminal', WT)

      const failingState = minimalState({
        createTab: vi.fn(() => {
          throw new Error('boom')
        }) as never
      })
      expect(reopenClosedAgentTerminalSnapshot(() => failingState, WT, snapshot)).toBe(false)
    })

    it('rebases agentMeta cwds when workspace is renamed', () => {
      const remapped = remapClosedAgentTerminalMeta(
        {
          agent: 'claude',
          cwd: '/work/repo-a/nested',
          providerSession: { key: 'session_id', id: 's1', cwd: '/work/repo-a/nested' }
        },
        '/work/repo-a',
        '/work/repo-b'
      )
      expect(remapped).toEqual({
        agent: 'claude',
        cwd: '/work/repo-b/nested',
        providerSession: { key: 'session_id', id: 's1', cwd: '/work/repo-b/nested' }
      })
    })
  })

  describe('native chat (agent-session) reopen stack', () => {
    it('enforces max 10 cap, deduplicates by sessionId, and supports rename/clear', () => {
      for (let i = 0; i < MAX_RECENT_CLOSED_AGENT_RECORDS + 3; i += 1) {
        pushClosedNativeChatRecord(WT, {
          sessionId: `sess-${i}`,
          agent: 'claude',
          executionHostId: 'local'
        })
      }
      expect(peekClosedNativeChatRecords(WT)).toHaveLength(MAX_RECENT_CLOSED_AGENT_RECORDS)
      expect(peekClosedNativeChatRecords(WT)[0]?.sessionId).toBe('sess-12')

      // Re-pushing an older session moves it to the top without duplicating.
      pushClosedNativeChatRecord(WT, {
        sessionId: 'sess-5',
        agent: 'claude',
        executionHostId: 'local'
      })
      const afterDedupe = peekClosedNativeChatRecords(WT)
      expect(afterDedupe).toHaveLength(MAX_RECENT_CLOSED_AGENT_RECORDS)
      expect(afterDedupe[0]?.sessionId).toBe('sess-5')
      expect(afterDedupe.filter((entry) => entry.sessionId === 'sess-5')).toHaveLength(1)

      renameClosedNativeChatWorktree(WT, 'repo-1::/work/repo-b')
      expect(peekClosedNativeChatRecords(WT)).toHaveLength(0)
      expect(peekClosedNativeChatRecords('repo-1::/work/repo-b')[0]?.sessionId).toBe('sess-5')

      clearClosedNativeChatWorktree('repo-1::/work/repo-b')
      expect(peekClosedNativeChatRecords('repo-1::/work/repo-b')).toHaveLength(0)
    })

    it('skips cleanup/provisional/retained closes and reopens user-closed chat tabs', () => {
      let currentState = minimalState()
      const set = (updater: (s: AppState) => Partial<AppState>): void => {
        currentState = { ...currentState, ...updater(currentState) }
      }
      const chatTab = {
        id: 'agent-session:chat-1',
        entityId: 'chat-1',
        worktreeId: WT,
        contentType: 'agent-session',
        agentSessionAgent: 'claude',
        executionHostId: 'local',
        customLabel: 'Bug Hunt',
        color: '#00ff00',
        groupId: 'g1',
        label: 'Claude',
        createdAt: 1
      } as Tab

      expect(
        recordClosedNativeChatTab(set, currentState, WT, chatTab, { recordClose: 'cleanup' })
      ).toBe(false)
      expect(recordClosedNativeChatTab(set, currentState, WT, chatTab, { provisional: true })).toBe(
        false
      )
      expect(
        recordClosedNativeChatTab(set, currentState, WT, chatTab, { retainedChatView: true })
      ).toBe(false)
      expect(peekClosedNativeChatRecords(WT)).toHaveLength(0)
      expect(currentState.recentlyClosedTabKindsByWorktree[WT]).toBeUndefined()

      expect(recordClosedNativeChatTab(set, currentState, WT, chatTab)).toBe(true)
      expect(peekClosedNativeChatRecords(WT)).toHaveLength(1)
      expect(currentState.recentlyClosedTabKindsByWorktree[WT]).toEqual(['agent-session'])

      const openProvisionalTab = vi.fn(() => ({ id: 'agent-session:chat-1' }) as Tab)
      const openExistingSession = vi.fn(async () => 'activated' as const)
      const setTabCustomLabel = vi.fn()
      const setUnifiedTabColor = vi.fn()
      currentState = minimalState({
        setTabCustomLabel: setTabCustomLabel as never,
        setUnifiedTabColor: setUnifiedTabColor as never
      })

      expect(
        reopenClosedNativeChatTab(() => currentState, WT, {
          openProvisionalTab,
          openExistingSession
        })
      ).toBe(true)
      expect(openProvisionalTab).toHaveBeenCalledWith(
        expect.objectContaining({
          worktreeId: WT,
          sessionId: 'chat-1',
          agent: 'claude',
          executionHostId: 'local',
          activate: true
        })
      )
      expect(openExistingSession).toHaveBeenCalledWith(
        { workspaceId: WT, sessionId: 'chat-1' },
        expect.any(Object)
      )
      expect(setTabCustomLabel).toHaveBeenCalledWith('agent-session:chat-1', 'Bug Hunt')
      expect(setUnifiedTabColor).toHaveBeenCalledWith('agent-session:chat-1', '#00ff00')
      expect(reopenClosedNativeChatTab(() => currentState, WT)).toBe(false)
    })

    it('syncs native chat records across worktree rename and removal via store subscription', () => {
      let state = minimalState()
      const listeners = new Set<(s: AppState, prev: AppState) => void>()
      const store = {
        subscribe: (fn: (s: AppState, prev: AppState) => void) => {
          listeners.add(fn)
          return () => listeners.delete(fn)
        }
      }
      const update = (next: AppState): void => {
        const prev = state
        state = next
        for (const fn of listeners) {
          fn(state, prev)
        }
      }
      syncClosedNativeChatWorktreeLifecycle(store)
      const kinds = ['agent-session' as const]
      pushClosedNativeChatRecord(WT, {
        sessionId: 'chat-sync-1',
        agent: 'claude',
        executionHostId: 'local'
      })
      update(minimalState({ recentlyClosedTabKindsByWorktree: { [WT]: kinds } }))
      update(
        minimalState({ recentlyClosedTabKindsByWorktree: { 'repo-1::/work/repo-renamed': kinds } })
      )
      expect(peekClosedNativeChatRecords(WT)).toHaveLength(0)
      expect(peekClosedNativeChatRecords('repo-1::/work/repo-renamed')[0]?.sessionId).toBe(
        'chat-sync-1'
      )
      update(minimalState({ recentlyClosedTabKindsByWorktree: {} }))
      expect(peekClosedNativeChatRecords('repo-1::/work/repo-renamed')).toHaveLength(0)
    })
  })
})
