import type {
  AiVaultSearchSort,
  AiVaultSession
} from '../../../../../../shared/ai-vault/contracts/ai-vault-types'
import { splitAiVaultSearchQuery } from '../../../../../../shared/ai-vault/search/ai-vault-search-query-operators'

function newestFirst(a: AiVaultSession, b: AiVaultSession): number {
  return (b.updatedAt ?? b.modifiedAt).localeCompare(a.updatedAt ?? a.modifiedAt)
}

export function rankHistoryMatches(
  rows: AiVaultSession[],
  query: string,
  sort?: AiVaultSearchSort
): AiVaultSession[] {
  const terms = splitAiVaultSearchQuery(query).terms.map((term) => term.toLowerCase())
  if (sort === 'newest' || !terms.length) {
    return rows.sort(newestFirst)
  }
  const phrase = terms.join(' ')
  const ranked = rows.map((row) => {
    const title = row.title.trim().toLowerCase()
    const rank =
      title === phrase
        ? 3
        : title.includes(phrase)
          ? 2
          : terms.every((term) => title.includes(term))
            ? 1
            : 0
    return { row, rank }
  })
  return ranked
    .sort((a, b) => b.rank - a.rank || (a.rank === 3 ? newestFirst(a.row, b.row) : 0))
    .map(({ row }) => row)
}
