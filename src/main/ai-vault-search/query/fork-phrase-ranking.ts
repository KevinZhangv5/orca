import { parseCanonicalCodexRollout } from '../../ai-vault/scanners/codex/codex-session-root-dedup'
import type { MessageRow, RankedSession } from './session-search-hit-ranking'
import { SESSION_SEARCH_MESSAGE_CANDIDATES } from './session-search-postings'

export function bestSearchMessages(rows: readonly MessageRow[]) {
  const best = new Map<number, MessageRow>()
  for (const row of rows) {
    const previous = best.get(row.session_row_id)
    if (
      !previous ||
      (row.exact && !previous.exact) ||
      (row.exact === previous.exact &&
        (row.score > previous.score ||
          (row.score === previous.score && row.rowid < previous.rowid)))
    ) {
      best.set(row.session_row_id, row)
    }
  }
  return best
}

export function includeRelatedMessages(phrase: MessageRow[], related: MessageRow[]) {
  const ids = new Set(phrase.map((row) => row.rowid))
  const others = related.filter((row) => !ids.has(row.rowid))
  if (!others.length) {
    return { rows: phrase, route: 'phrase' as const }
  }
  return {
    rows: [...phrase.map((row) => ({ ...row, exact: true })), ...others].slice(
      0,
      SESSION_SEARCH_MESSAGE_CANDIDATES
    ),
    route: 'and' as const
  }
}

// Match history's Codex thread identity, keeping the highest-ranked page and its evidence.
export function distinctSearchThreads(rows: RankedSession[]): RankedSession[] {
  const seen = new Set<string>()
  return rows.filter(({ session }) => {
    if (session.agent !== 'codex') {
      return true
    }
    const rollout = parseCanonicalCodexRollout(session.file_path)
    if (!rollout) {
      return true
    }
    const key = JSON.stringify([rollout.namespace, session.session_id])
    if (seen.has(key)) {
      return false
    }
    seen.add(key)
    return true
  })
}
