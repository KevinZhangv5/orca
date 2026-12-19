import {
  getTuiAgentLaunchCommand,
  isTuiAgent,
  TUI_AGENT_CONFIG
} from '../../../../../shared/agent-launch/catalog/tui-agent-config'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import { getAgentResumeArgv } from '../../../../../shared/agent-launch/startup/agent-resume-argv'
import { resolveAgentStartupPlanInputs } from '../../../../../shared/agent-launch/startup/agent-startup-plan-inputs'
import { buildAgentResumeStartupPlan } from '../../../../../shared/agent-launch/startup/tui-agent-resume-startup'
import { buildAgentStartupPlan } from '../../../../../shared/agent-launch/startup/tui-agent-startup'
import {
  isResumableTuiAgent,
  type AgentProviderSessionMetadata,
  type SleepingAgentLaunchConfig
} from '../../../../../shared/agent-session/lifecycle/agent-session-resume'
import type { AgentType } from '../../../../../shared/agent-status/contracts/agent-status-types'
import { isAiVaultAgent } from '../../../../../shared/ai-vault/contracts/ai-vault-types'
import { buildAiVaultLocalResumeStartup } from '../../../../../shared/ai-vault/resume/ai-vault-resume-startup'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { rebasePathInsideRoot } from '../../../../../shared/file-access/cross-platform-path'
import { collectAgentPaneConversations } from '@/lib/agent-session/identity/pane-agent-conversations'
import { getKnownExecutionHostIdForWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner'
import type { RecentlyClosedTabPosition } from '../../slices/tabs/recently-closed-tab-position'
import type { AppState } from '../../types'
import type { ClosedTerminalTabSnapshot } from './recently-closed-terminal-tabs'

export type ClosedAgentTerminalMeta = {
  agent: TuiAgent
  providerSession?: AgentProviderSessionMetadata
  cwd?: string
  executionHostId?: ExecutionHostId
  launchConfig?: SleepingAgentLaunchConfig
}

export type ClosedNativeChatRecord = {
  sessionId: string
  agent: TuiAgent
  executionHostId: ExecutionHostId
  customTitle?: string
  color?: string
  position?: RecentlyClosedTabPosition
}

export type PendingAgentStartup = {
  command: string
  cwd?: string
  env?: Record<string, string>
  envToDelete?: string[]
  launchConfig?: SleepingAgentLaunchConfig
  launchAgent: TuiAgent
  resumeProviderSession?: AgentProviderSessionMetadata
}

const isTuiAgentType = (agent: AgentType | null | undefined): agent is TuiAgent => isTuiAgent(agent)

export function safeHostId(state: AppState, worktreeId: string): ExecutionHostId | undefined {
  try {
    return getKnownExecutionHostIdForWorktree(state, worktreeId) ?? undefined
  } catch {
    return undefined
  }
}

export function captureClosedTerminalAgentMeta(
  state: AppState,
  worktreeId: string,
  tabId: string
): ClosedAgentTerminalMeta | null {
  const hostId = safeHostId(state, worktreeId)
  const sleeping = Object.entries(state.sleepingAgentSessionsByPaneKey ?? {}).find(
    ([paneKey, rec]) => rec.tabId === tabId || paneKey.startsWith(`${tabId}:`)
  )?.[1]
  const pending = state.pendingStartupByTabId?.[tabId]
  const tab = state.tabsByWorktree?.[worktreeId]?.find((entry) => entry.id === tabId)

  let hit: {
    agent: TuiAgent
    providerSession?: AgentProviderSessionMetadata
    launchConfig?: SleepingAgentLaunchConfig
    hostId?: ExecutionHostId
  } | null = null

  try {
    const conv = collectAgentPaneConversations(state, isTuiAgentType, {
      tab: { worktreeId, tabId },
      includeLastReported: true
    })[0]
    if (conv) {
      hit = {
        agent: conv.agent,
        providerSession: conv.providerSession,
        launchConfig: sleeping?.launchConfig ?? pending?.launchConfig,
        hostId: conv.executionHostId
      }
    }
  } catch {
    // Partial test stores may omit slices read by collectAgentPaneConversations.
  }

  if (!hit && typeof state.agentStatusByPaneKey?.entries === 'function') {
    const activeLeaf = state.terminalLayoutsByTabId?.[tabId]?.activeLeafId
    const activeKey = activeLeaf ? `${tabId}:${activeLeaf}` : null
    const entries = [...state.agentStatusByPaneKey.entries()].sort(([a], [b]) =>
      a === activeKey ? -1 : b === activeKey ? 1 : 0
    )
    const row = entries.find(
      ([paneKey, entry]) =>
        (entry.tabId === tabId || paneKey.startsWith(`${tabId}:`)) && isTuiAgent(entry.agentType)
    )?.[1]
    if (row && isTuiAgent(row.agentType)) {
      hit = {
        agent: row.agentType,
        providerSession: !row.resumeRetired ? row.providerSession : undefined,
        launchConfig: sleeping?.launchConfig
      }
    }
  }

  if (!hit && sleeping && isTuiAgent(sleeping.agent)) {
    hit = {
      agent: sleeping.agent,
      providerSession: sleeping.providerSession,
      launchConfig: sleeping.launchConfig
    }
  }
  if (!hit && pending?.launchAgent && isTuiAgent(pending.launchAgent)) {
    hit = {
      agent: pending.launchAgent,
      providerSession: pending.resumeProviderSession,
      launchConfig: pending.launchConfig
    }
  }
  if (!hit && tab?.launchAgent && isTuiAgent(tab.launchAgent)) {
    hit = { agent: tab.launchAgent }
  }
  if (!hit) {
    return null
  }
  const cwd = hit.providerSession?.cwd ?? tab?.startupCwd
  const execHost = hit.hostId ?? hostId
  return {
    agent: hit.agent,
    ...(hit.providerSession ? { providerSession: hit.providerSession } : {}),
    ...(cwd ? { cwd } : {}),
    ...(execHost ? { executionHostId: execHost } : {}),
    ...(hit.launchConfig ? { launchConfig: hit.launchConfig } : {})
  }
}

export function captureClosedTerminalAgentMetaPatch(
  state: AppState,
  worktreeId: string,
  tabId: string
): { agentMeta?: ClosedAgentTerminalMeta } {
  const agentMeta = captureClosedTerminalAgentMeta(state, worktreeId, tabId)
  return agentMeta ? { agentMeta } : {}
}

export function remapClosedAgentTerminalMeta(
  meta: ClosedAgentTerminalMeta | undefined,
  oldWorktreePath: string,
  newWorktreePath: string
): ClosedAgentTerminalMeta | undefined {
  if (!meta) {
    return undefined
  }
  const nextCwd = meta.cwd && rebasePathInsideRoot(meta.cwd, oldWorktreePath, newWorktreePath)
  const nextSessionCwd =
    meta.providerSession?.cwd &&
    rebasePathInsideRoot(meta.providerSession.cwd, oldWorktreePath, newWorktreePath)
  if (!nextCwd && !nextSessionCwd) {
    return meta
  }
  return {
    ...meta,
    ...(nextCwd ? { cwd: nextCwd } : {}),
    ...(meta.providerSession && nextSessionCwd
      ? { providerSession: { ...meta.providerSession, cwd: nextSessionCwd } }
      : {})
  }
}

export function buildClosedAgentTerminalPendingStartup(
  state: AppState,
  _worktreeId: string,
  snapshot: ClosedTerminalTabSnapshot
): PendingAgentStartup | null {
  const meta = snapshot.agentMeta
  if (!meta) {
    return null
  }
  const cwd = meta.cwd ?? snapshot.startupCwd
  const session =
    meta.providerSession && isAiVaultAgent(meta.agent)
      ? {
          agent: meta.agent,
          sessionId: meta.providerSession.id,
          cwd: cwd ?? null,
          codexHome: null,
          ...(meta.executionHostId ? { executionHostId: meta.executionHostId } : {}),
          ...(meta.providerSession.transcriptPath
            ? { filePath: meta.providerSession.transcriptPath }
            : {})
        }
      : null
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent
  const fallbackPlatform: NodeJS.Platform = ua.includes('Windows')
    ? 'win32'
    : ua.includes('Mac')
      ? 'darwin'
      : 'linux'
  const host = {
    platform: fallbackPlatform,
    codexHome: null,
    liveShell: fallbackPlatform === 'win32' ? ('powershell' as const) : ('posix' as const)
  }
  const inputs = resolveAgentStartupPlanInputs({
    agent: meta.agent,
    settings: state.settings ?? {},
    platform: host.platform,
    isRemote: false,
    shell: host.liveShell,
    ...(meta.launchConfig?.agentArgs ? { agentArgs: meta.launchConfig.agentArgs } : {})
  })
  if (
    meta.providerSession &&
    isResumableTuiAgent(meta.agent) &&
    getAgentResumeArgv(meta.agent, meta.providerSession)
  ) {
    if (session) {
      const s = buildAiVaultLocalResumeStartup({
        session,
        host,
        settings: state.settings,
        embedCwd: false
      })
      if (s.command.trim()) {
        return {
          command: s.command,
          ...((s.cwd ?? cwd) ? { cwd: s.cwd ?? cwd } : {}),
          ...(s.env ? { env: s.env } : {}),
          ...(s.envToDelete ? { envToDelete: s.envToDelete } : {}),
          ...(s.launchConfig ? { launchConfig: s.launchConfig } : {}),
          launchAgent: meta.agent,
          resumeProviderSession: s.providerSession ?? meta.providerSession
        }
      }
    } else {
      const plan = buildAgentResumeStartupPlan({
        ...inputs,
        agent: meta.agent,
        providerSession: meta.providerSession,
        launchCwd: cwd ?? null,
        resumeInLaunchCwd: true
      })
      if (plan?.launchCommand.trim()) {
        return {
          command: plan.launchCommand,
          ...(cwd ? { cwd } : {}),
          ...(plan.env ? { env: plan.env } : {}),
          launchConfig: plan.launchConfig,
          launchAgent: meta.agent,
          resumeProviderSession: meta.providerSession
        }
      }
    }
  }
  const plan = buildAgentStartupPlan({ ...inputs, prompt: '', allowEmptyPromptLaunch: true })
  const command =
    plan?.launchCommand.trim() ||
    inputs.cmdOverrides[meta.agent]?.trim() ||
    getTuiAgentLaunchCommand(TUI_AGENT_CONFIG[meta.agent], host.platform)
  return command.trim()
    ? {
        command,
        ...(cwd ? { cwd } : {}),
        ...(plan?.env ? { env: plan.env } : {}),
        ...(plan?.launchConfig ? { launchConfig: plan.launchConfig } : {}),
        launchAgent: meta.agent
      }
    : null
}
