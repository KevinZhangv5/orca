import { expect, it } from 'vitest'
import { addSyntheticSession, openSessionSearchHarness } from './session-search-engine-test-fixture'
import { insertSearchMessage } from '../storage/session-search-message-rows'

it('finds a Han phrase inside a sentence without matching isolated characters or leaking separators', async () => {
  const index = await openSessionSearchHarness('ss-han')
  try {
    for (const [id, text] of ['请解释完整上下文用法', '上下两段文字', '查看Codex历史'].entries()) {
      addSyntheticSession(index.db, { id: id + 1, rows: 0 })
      insertSearchMessage(index.db, id + 1, { role: 'user', text, timestamp: null })
    }
    const hits = index.engine.search({ query: '上下文', scope: 'conversation' }).hits
    expect(hits.map((hit) => hit.sessionId)).toEqual(['1'])
    expect(hits[0]?.evidence?.snippet).toBe('请解释完整[[上下文]]用法')
    expect(index.engine.search({ query: 'Codex历史' }).hits.map((hit) => hit.sessionId)).toEqual([
      '3'
    ])
    expect(index.engine.search({ query: '"解释 用法"' }).hits).toEqual([])
    insertSearchMessage(index.db, 2, { role: 'user', text: '解释用法', timestamp: null })
    expect(index.engine.search({ query: '解释 用法' }).hits.map((hit) => hit.sessionId)).toEqual([
      '2',
      '1'
    ])
    expect(index.engine.search({ query: '"解释 用法"' }).hits.map((hit) => hit.sessionId)).toEqual([
      '2'
    ])
  } finally {
    await index.close()
  }
})

it('keeps a matching Codex thread once across pages, with title hits before text and an explicit newest sort', async () => {
  const index = await openSessionSearchHarness('ss-thread-pages')
  try {
    const thread = '11111111-1111-4111-8111-111111111111'
    const root = `/sessions/rollout-2026-01-01T10-00-00-${thread}`
    for (const [id, path] of [root, `${root}_${thread}`].entries()) {
      addSyntheticSession(index.db, {
        id: id + 1,
        agent: 'codex',
        sessionFilePath: `${path}.jsonl`,
        rows: 0
      })
      index.db
        .prepare('UPDATE sessions SET session_id=?, title=? WHERE id=?')
        .run(thread, '解释完整上下文', id + 1)
    }
    addSyntheticSession(index.db, { id: 3, rows: 0 })
    insertSearchMessage(index.db, 3, {
      role: 'assistant',
      text: '使用 ctrl+tab 查看上下文',
      timestamp: null
    })
    const page = index.engine.search({ query: '上下文', limit: 1 })
    expect(page.hits.map((hit) => hit.sessionId)).toEqual([thread])
    const next = index.engine.search({ query: '上下文', limit: 1, cursor: page.page.cursor! })
    expect(next.hits.map((hit) => hit.sessionId)).toEqual(['3'])
    expect(next.page.hasMore).toBe(false)
    expect(
      index.engine
        .search({ query: '上下文', filters: { sort: 'newest' } })
        .hits.map((hit) => hit.sessionId)
    ).toEqual(['3', thread])
    expect(index.engine.search({ query: 'Tab' }).hits.map((hit) => hit.sessionId)).toEqual(['3'])
    expect(
      index.engine.search({ query: '“查看 上下文”' }).hits.map((hit) => hit.sessionId)
    ).toEqual(['3'])
  } finally {
    await index.close()
  }
})
