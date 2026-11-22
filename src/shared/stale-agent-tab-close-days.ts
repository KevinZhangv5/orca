export type StaleAgentTabSettings = {
  /** Days before completed background agent tabs close automatically. Zero disables cleanup. */
  staleAgentTabCloseDays?: number
}

export const DEFAULT_STALE_AGENT_TAB_CLOSE_DAYS = 30
export const MAX_STALE_AGENT_TAB_CLOSE_DAYS = 3650

export function normalizeStaleAgentTabCloseDays(value: unknown): number | undefined {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= MAX_STALE_AGENT_TAB_CLOSE_DAYS
    ? value
    : undefined
}

export function resolveStaleAgentTabCloseDays(value: unknown): number {
  return normalizeStaleAgentTabCloseDays(value) ?? DEFAULT_STALE_AGENT_TAB_CLOSE_DAYS
}
