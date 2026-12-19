import { isTuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent-config'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import { getAgentResumeArgv } from '../../../../shared/agent-launch/startup/agent-resume-argv'
import { buildAgentResumeStartupPlan } from '../../../../shared/agent-launch/startup/tui-agent-resume-startup'
import {
  isResumableTuiAgent,
  type AgentProviderSessionMetadata,
  type SleepingAgentLaunchConfig
} from '../../../../shared/agent-session/lifecycle/agent-session-resume'
import type { AgentType } from '../../../../shared/agent-status/contracts/agent-status-types'
import { structuredAgentSessionTabId } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import { getStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { newReopenedChatTabId } from '../chat/agent-session-tab-identity'
import { collectLayoutLeafIdsInOrder } from '../../../../shared/workspace-layout/terminal-topology/terminal-pane-tree'
import {
  paneKeyOf,
  type LayoutTab,
  type LayoutTerminalTab,
  type WorkspaceLayout
} from '../../../../shared/workspace-layout/workspace-layout-model'
import type { ClosedTabPlace, ClosedTabRecord } from './closed-tab-reopen-stack'
import type { ClosedTabReopenHost } from './closed-tab-reopen'

export type ClosedMainAgentTerminalMeta = {
  agent: TuiAgent
  providerSession?: AgentProviderSessionMetadata
  cwd?: string
  launchConfig?: SleepingAgentLaunchConfig
}

export type ClosedMainAgentSessionTabRecord = {
  kind: 'agent-session'
  sessionId: string
  agent: TuiAgent
}

export function captureMainTerminalAgentMeta(
  workspace: WorkspaceLayout,
  tab: LayoutTerminalTab
): ClosedMainAgentTerminalMeta | undefined {
  const leafIds = tab.panes.root ? collectLayoutLeafIdsInOrder(tab.panes.root) : []
  for (const leafId of leafIds) {
    const leaf = workspace.leaves?.[leafId]
    const saved = leaf?.resume ?? leaf?.sleeping
    if (saved && isTuiAgent(saved.agent)) {
      const cwd = saved.providerSession.cwd ?? tab.terminal.startupCwd
      return {
        agent: saved.agent,
        providerSession: saved.providerSession,
        ...(cwd ? { cwd } : {}),
        ...(saved.launchConfig ? { launchConfig: saved.launchConfig } : {})
      }
    }
  }
  if (tab.terminal.launchAgent && isTuiAgent(tab.terminal.launchAgent)) {
    return {
      agent: tab.terminal.launchAgent,
      ...(tab.terminal.startupCwd ? { cwd: tab.terminal.startupCwd } : {})
    }
  }
  return undefined
}

export function captureMainAgentSessionRecord(
  tab: LayoutTab
): ClosedMainAgentSessionTabRecord | null {
  if (
    tab.kind !== 'agent-session' ||
    !tab.agentSessionAgent ||
    !isTuiAgent(tab.agentSessionAgent)
  ) {
    return null
  }
  return {
    kind: 'agent-session',
    sessionId: tab.entityId,
    agent: tab.agentSessionAgent
  }
}

export function rebaseMainAgentTerminalMeta(
  meta: ClosedMainAgentTerminalMeta | undefined,
  rebase: (path: string) => string
): ClosedMainAgentTerminalMeta | undefined {
  if (!meta) {
    return undefined
  }
  const cwd = meta.cwd ? rebase(meta.cwd) : undefined
  const sessionCwd = meta.providerSession?.cwd ? rebase(meta.providerSession.cwd) : undefined
  if (cwd === meta.cwd && sessionCwd === meta.providerSession?.cwd) {
    return meta
  }
  return {
    ...meta,
    ...(cwd ? { cwd } : {}),
    ...(meta.providerSession && sessionCwd
      ? { providerSession: { ...meta.providerSession, cwd: sessionCwd } }
      : {})
  }
}

export function resolveLiveMainTerminalAgentMeta(
  workspace: WorkspaceLayout | undefined,
  tabId: string,
  getAgentStatusRowsForPane: (paneKey: string) => readonly {
    agentType?: AgentType
    providerSession?: AgentProviderSessionMetadata
    resumeRetired?: boolean
  }[]
): ClosedMainAgentTerminalMeta | undefined {
  if (!workspace) {
    return undefined
  }
  const tab = workspace.tabs.find((entry) => entry.id === tabId)
  if (!tab || tab.kind !== 'terminal') {
    return undefined
  }
  const leafIds = tab.panes.root ? collectLayoutLeafIdsInOrder(tab.panes.root) : []
  for (const leafId of leafIds) {
    const rows = getAgentStatusRowsForPane(paneKeyOf(tab.entityId, leafId))
    for (const row of rows) {
      if (!isTuiAgent(row.agentType)) {
        continue
      }
      const providerSession = !row.resumeRetired ? row.providerSession : undefined
      const cwd = providerSession?.cwd ?? tab.terminal.startupCwd
      return {
        agent: row.agentType,
        ...(providerSession ? { providerSession } : {}),
        ...(cwd ? { cwd } : {})
      }
    }
  }
  return undefined
}

export function enrichMainClosedTerminalRecord(
  host: ClosedTabReopenHost,
  worktreeId: string,
  record: ClosedTabRecord | null
): ClosedTabRecord | null {
  if (!record || record.kind !== 'terminal' || record.agentMeta?.providerSession) {
    return record
  }
  const liveMeta = host.resolveTerminalAgentMeta?.(worktreeId, record.closedTabId)
  if (!liveMeta) {
    return record
  }
  return {
    ...record,
    agentMeta: record.agentMeta
      ? {
          ...record.agentMeta,
          ...liveMeta
        }
      : liveMeta
  }
}

export type MainAgentTerminalCreateParams = {
  cwd?: string
  shellOverride?: string
  targetGroupId?: string
  command?: string
  env?: Record<string, string>
  launchConfig?: SleepingAgentLaunchConfig
  launchAgent?: TuiAgent
  resumeProviderSession?: AgentProviderSessionMetadata
  agent?: TuiAgent
}

export function buildMainAgentTerminalCreateParams(args: {
  meta: ClosedMainAgentTerminalMeta
  cwd?: string
  shellOverride?: string
  groupId?: string
  platform: NodeJS.Platform
  cmdOverrides?: Partial<Record<TuiAgent, string>>
}): MainAgentTerminalCreateParams {
  const cwd = args.meta.cwd ?? args.cwd
  const base: MainAgentTerminalCreateParams = {
    ...(cwd ? { cwd } : {}),
    ...(args.shellOverride ? { shellOverride: args.shellOverride } : {}),
    ...(args.groupId ? { targetGroupId: args.groupId } : {})
  }
  if (
    args.meta.providerSession &&
    isResumableTuiAgent(args.meta.agent) &&
    getAgentResumeArgv(args.meta.agent, args.meta.providerSession)
  ) {
    const plan = buildAgentResumeStartupPlan({
      agent: args.meta.agent,
      providerSession: args.meta.providerSession,
      cmdOverrides: args.cmdOverrides ?? {},
      platform: args.platform,
      launchCwd: cwd ?? null,
      ...(args.meta.launchConfig
        ? { agentArgs: args.meta.launchConfig.agentArgs, agentEnv: args.meta.launchConfig.agentEnv }
        : {}),
      resumeInLaunchCwd: true
    })
    if (plan?.launchCommand.trim()) {
      return {
        ...base,
        command: plan.launchCommand,
        ...(plan.env ? { env: plan.env } : {}),
        ...(plan.launchConfig ? { launchConfig: plan.launchConfig } : {}),
        launchAgent: args.meta.agent,
        resumeProviderSession: args.meta.providerSession
      }
    }
  }
  return {
    ...base,
    agent: args.meta.agent
  }
}

export async function reopenMainAgentTerminalOrFallback(
  host: ClosedTabReopenHost,
  worktreeId: string,
  record: Extract<ClosedTabRecord, { kind: 'terminal' }>,
  place: ClosedTabPlace | undefined
): Promise<string> {
  const at = place ? { groupId: place.groupId } : {}
  if (record.agentMeta && host.createAgentTerminal) {
    try {
      return await host.createAgentTerminal(worktreeId, {
        ...at,
        ...(record.startupCwd ? { cwd: record.startupCwd } : {}),
        ...(record.shellOverride ? { shellOverride: record.shellOverride } : {}),
        agentMeta: record.agentMeta
      })
    } catch {
      // Safe fallback to plain shell reopen if agent resume/launch fails.
    }
  }
  return host.createTerminal(worktreeId, {
    ...at,
    ...(record.startupCwd ? { cwd: record.startupCwd } : {}),
    ...(record.shellOverride ? { shellOverride: record.shellOverride } : {})
  })
}

export async function reopenMainAgentSessionTab(
  host: ClosedTabReopenHost,
  worktreeId: string,
  record: ClosedMainAgentSessionTabRecord,
  place: ClosedTabPlace | undefined
): Promise<string | null> {
  const chatHost = getStructuredAgentSessionHost()
  const requestedTabId = chatHost
    ? newReopenedChatTabId()
    : structuredAgentSessionTabId(record.sessionId)
  const reply = await host.applyLayoutCommand({
    type: 'openAgentSessionTab',
    workspace: worktreeId,
    tabId: requestedTabId,
    sessionId: record.sessionId,
    agent: record.agent,
    ...(place ? { groupId: place.groupId, index: place.index } : {})
  })
  if (!reply.ok) {
    throw new Error(reply.code)
  }
  const tabId = reply.result.tabId ?? requestedTabId
  if (chatHost) {
    await chatHost.setSessionTabVisibility(record.sessionId, true, tabId).catch(() => {})
  }
  return tabId
}
