import React, { useState } from 'react'
import { SlidersHorizontal, SquareTerminal, ChevronDown } from 'lucide-react'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { ActivityPopoutContent } from '../sidebar/activity-popout'
import { ActivityStatusGroupHeader } from './thread-list/activity-thread-controls'
import { ActivityThreadRow } from './thread-list/activity-thread-row'
import { AgentTerminalDialog } from '../dashboard/terminal-preview/AgentTerminalDialog'
import { Popover, PopoverAnchor } from '../ui/popover'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { useAppStore } from '@/store'
import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import { makeRepo, makeTab, makeWorktree } from './activity-thread.test-fixture'
import type { AgentPaneThread } from './threads/activity-thread-types'
import type { TerminalPreviewDataPayload } from '../../../../shared/terminal/replay/terminal-preview'
import type { DashboardCard } from '../../../../shared/agent-status/presentation/dashboard-snapshot'

const source = [
  ['resume', 'resume', 'main', 'Interrupted by user', 7200],
  [
    'orca',
    '1',
    'feat/sidebar-activity-popout',
    '已提交到本地分支 feat/sidebar-activity-popout，工作区干净。\n984ae4ccd3e：放大活动浮窗，支持拖动调整并全局记住尺寸。',
    14
  ],
  [
    'ai-ops',
    'OpenClaw 把本地装的这个OpenClaw删掉 我记得是装哪个项目来着',
    'codex/ops-skill-opt',
    '找到了，是 Easel。安装记录显示，本机的 OpenClaw 是 Easel 安装时拉进来的，用作后台运行引擎。已恢复本地环境，工作台已启动。',
    23
  ],
  [
    'second-brain',
    'Users kevin Documents Project second',
    'master',
    '三场会议的主总结、逐字稿和路禹的两份共享文档已归档。逐字稿保留了说话人和时间戳，稿首附了原视频回放链接。',
    32
  ],
  [
    'orca',
    '继续',
    'feat/sidebar-activity-popout',
    '在 Orca 的「设置 → 快捷键」里搜索「切换活动浮窗」。点击添加快捷键，录入你想用的组合键即可。',
    39
  ],
  [
    'second-brain',
    'Users kevin Documents Project second',
    'master',
    '已整理会议时间、议题和待办，并检查共享文档中的回放链接。',
    42
  ],
  [
    'orca',
    'Image 1 这两个选项是啥意思 聚焦还有完整上下文',
    'feat/sidebar-activity-popout',
    '聚焦视图突出当前活动，完整上下文保留会话的更多历史信息。',
    55
  ]
] as const
const threads: AgentPaneThread[] = source.map(([repo, title, branch, msg, age], i) => ({
  paneKey: String(i),
  paneTitle: title,
  worktree: { ...makeWorktree(), displayName: branch, branch },
  repo: { ...makeRepo(), displayName: repo },
  tab: makeTab(),
  agentType: 'codex',
  currentAgentState: null,
  currentAgentEntry: null,
  paneEntry: {
    state: 'done',
    paneKey: String(i),
    terminalTitle: title,
    stateHistory: [],
    prompt: title,
    updatedAt: Date.now(),
    stateStartedAt: Date.now(),
    interrupted: i === 0
  },
  responsePreview: msg,
  latestTimestamp: Date.now() - age * 60000,
  latestEvent: null,
  events: [],
  unread: i === 4
}))
const noop = () => {}
const labels = ['原版', 'A · 单行正文', 'B · 两行引文', 'C · 按需展开']
const bodyStyles = `
.review-row[data-mode="1"] .line-clamp-2 {
  -webkit-line-clamp: 1; color: var(--muted-foreground); font-size: 12px;
}
.review-row[data-mode="2"] .line-clamp-2 {
  margin: 3px 0; padding-left: 9px; border-left: 2px solid var(--border);
  color: color-mix(in srgb, var(--foreground) 72%, var(--background)); font-size: 12px;
}
.review-row[data-mode="3"]:not([data-expanded]) .line-clamp-2 { display: none; }
.review-row[data-mode="3"][data-expanded] .line-clamp-2 {
  display: block; margin-top: 4px; padding: 6px 9px; border-radius: var(--radius);
  background: var(--muted); font-size: 12px;
}
.review-row:not([data-mode="0"]) [role="listitem"] .flex-1.truncate { margin-right: 82px; }
.review-row[data-mode="3"] [role="listitem"] .flex-1.truncate { margin-right: 146px; }
`
function Review() {
  const [mode, setMode] = useState(1),
    [target, setTarget] = useState<AgentPaneThread | null>(null),
    [query, setQuery] = useState(''),
    [notice, setNotice] = useState(''),
    [fold, setFold] = useState(''),
    [expanded, setExpanded] = useState('')
  const open = useAppStore((s) => s.activityPopoutOpen),
    setOpen = useAppStore((s) => s.setActivityPopoutOpen)
  const jump = (t: AgentPaneThread) => {
    setTarget(null)
    setOpen(false)
    setNotice(`已模拟打开会话 · ${t.paneTitle}`)
  }
  const card: DashboardCard | null = target
    ? {
        paneKey: target.paneKey,
        ptyId: target.paneKey,
        repoId: 'preview',
        worktreeId: 'preview',
        tabId: 'preview',
        leafId: null,
        agentType: 'codex',
        repoName: target.repo!.displayName,
        worktreeName: target.worktree.displayName,
        task: target.paneTitle,
        bucket: 'done',
        dotState: 'done',
        startedAt: 0,
        finishedAt: 0,
        stateChangedAt: 0,
        unseen: true
      }
    : null
  return (
    <div className="min-h-[680px]">
      <style>{bodyStyles}</style>
      <div className="flex flex-wrap items-center gap-1">
        {labels.map((s, i) => (
          <Button
            key={s}
            size="sm"
            variant={mode === i ? 'default' : 'outline'}
            onClick={() => {
              setMode(i)
              setOpen(true)
              setNotice('')
            }}
          >
            {s}
          </Button>
        ))}
      </div>
      <Popover open={open && !target} onOpenChange={() => {}}>
        <PopoverAnchor className="mt-2 block h-px" />
        <ActivityPopoutContent>
          <div className="flex shrink-0 items-center gap-1 border-y px-2 py-1.5">
            <Input
              className="h-7 text-xs shadow-none"
              placeholder="筛选…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <SlidersHorizontal className="size-4 text-muted-foreground" />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto scrollbar-sleek">
            {['已中断', '完成'].map((name, k) => {
              const items = threads.filter(
                (t, i) =>
                  (i === 0) === (k === 0) &&
                  [t.paneTitle, t.responsePreview, t.repo?.displayName].join(' ').includes(query)
              )
              return (
                items.length > 0 && (
                  <React.Fragment key={name}>
                    <ActivityStatusGroupHeader
                      group={{
                        key: name,
                        label: name,
                        state: k ? 'done' : 'interrupted',
                        threads: items
                      }}
                      collapsed={fold === name}
                      onToggle={() => setFold(fold === name ? '' : name)}
                    />
                    {fold !== name &&
                      items.map((t) => (
                        <div
                          key={t.paneKey}
                          className="review-row relative"
                          data-mode={mode}
                          data-expanded={expanded === t.paneKey || undefined}
                        >
                          <ActivityThreadRow
                            thread={t}
                            selected={t === threads[1]}
                            compactMode
                            canJump
                            showJumpAction={false}
                            onSelect={jump}
                            onJump={jump}
                            onMarkRead={noop}
                            onMarkUnread={noop}
                            previewSuppressed
                          />
                          {mode > 0 && (
                            <div className="absolute bottom-[6px] right-14 flex items-center gap-1">
                              {mode === 3 && (
                                <Button
                                  variant="ghost"
                                  size="xs"
                                  className="h-4 gap-1 px-1 text-2xs text-muted-foreground"
                                  aria-expanded={expanded === t.paneKey}
                                  onClick={() =>
                                    setExpanded(expanded === t.paneKey ? '' : t.paneKey)
                                  }
                                >
                                  <ChevronDown className="size-3" />
                                  {expanded === t.paneKey ? '收起正文' : '查看正文'}
                                </Button>
                              )}
                              <Button
                                variant="ghost"
                                size="xs"
                                className="h-4 gap-1 px-1 text-2xs text-muted-foreground"
                                aria-label={`快速回复 ${t.paneTitle}`}
                                onClick={() => setTarget(t)}
                              >
                                <SquareTerminal className="size-3" />
                                快速回复
                              </Button>
                            </div>
                          )}
                        </div>
                      ))}
                  </React.Fragment>
                )
              )
            })}
          </div>
        </ActivityPopoutContent>
      </Popover>
      {!open && !target && (
        <div className="mt-8 text-sm">
          {notice}
          <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
            重新打开活动浮窗
          </Button>
        </div>
      )}
      <AgentTerminalDialog
        card={card}
        onOpenChange={(v) => {
          if (!v) {
            setTarget(null)
          }
        }}
        onReveal={() => {
          if (target) {
            jump(target)
          }
        }}
      />
    </div>
  )
}
const setup = () => {
  let emit: ((v: TerminalPreviewDataPayload) => void) | undefined
  const history = new Map<string, string>()
  Object.assign(window.api, {
    terminalPreview: {
      connect: async (id: string) => {
        const t = threads[Number(id)]
        const old = Array.from({ length: 4 }, (_, n) =>
          [
            `› 查看「${t.repo!.displayName}」第 ${n + 1} 次会话记录`,
            '',
            t.responsePreview,
            ''
          ].join('\r\n')
        ).join('\r\n')
        return {
          snapshot: {
            scrollbackAnsi: `${old}\r\n`,
            data: `\x1b[1mCodex\x1b[0m  ·  ${t.repo!.displayName}\r\n\r\n› ${
              t.paneTitle
            }\r\n\r\n${t.responsePreview.replaceAll('\n', '\r\n')}\r\n\r\n› ${
              history.get(id) || ''
            }`,
            cols: 90,
            rows: 27
          },
          replay: []
        }
      },
      onData: (cb: typeof emit) => {
        emit = cb
        return () => {
          emit = undefined
        }
      },
      ack: async () => {},
      fit: async () => {},
      unsubscribe: async () => {},
      input: async (id: string, text: string) => {
        const data =
          text === '\r'
            ? '\r\n\r\n  已收到这条演示回复。\r\n\r\n› '
            : text === '\x7f'
              ? '\b \b'
              : text
        history.set(id, (history.get(id) || '') + data)
        emit?.({ type: 'data', ptyId: id, data, bytes: data.length })
      }
    }
  })
}
export const compare = defineFixture({
  width: 752,
  store: {
    settings: { ...getDefaultSettings('/preview'), uiLanguage: 'zh', theme: 'light' },
    activityPopoutOpen: true
  },
  setup,
  render: () => <Review />
})
