import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  agentConversationMarkdown, agentConversationTitle, createHostAgentHistoryPersistence, readAgentHistory,
  serializeAgentHistory, type AgentConversation, type AgentTurn,
} from './agentHistory'

const turn = (patch: Partial<AgentTurn>): AgentTurn => ({
  id: 't', question: '问', answer: '', state: 'done', step: '', materials: [], skipped: [], otherLinks: [],
  costCny: null, error: '', startedAt: 0, ...patch,
})

describe('readAgentHistory', () => {
  it('认不出的条目丢掉,缺的字段补默认值;既没有素材也没有一问的对话丢掉', () => {
    const conversations = readAgentHistory({
      version: 1,
      conversations: [
        {
          id: 'c1', title: '  黄金  走势 ', createdAt: 'x',
          materials: [
            { jobId: 'j1', title: '笔记一', url: 'https://www.xiaohongshu.com/explore/1', parser: 'dot', batchId: 'b1', state: 'ready' },
            { jobId: 'j1', title: '重复的' },
            { jobId: 'j2', url: 'https://www.xiaohongshu.com/explore/2', state: 'failed' },
            { title: '没有 jobId' },
          ],
          turns: [
            {
              id: 't1', question: '第一问', answer: '答[1]', state: 'weird', step: '读取素材', startedAt: 10, costCny: 0.02,
              materials: [{ n: 1, jobId: 'j1', title: '笔记一', url: 'u1', parser: 'dot' }, { n: 0, jobId: 'bad' }],
              skipped: [{ jobId: 'j3', title: '没笔记', reason: '没有笔记' }, { title: '没有 jobId' }],
              otherLinks: ['https://www.bilibili.com/video/BV1', 3],
            },
            { id: 't2', question: '' },
            { id: 't3', question: '出错的', state: 'error', startedAt: 20 },
          ],
        },
        { id: 'c1', turns: [{ id: 'dup', question: '重复的 id' }] },
        { id: 'empty', materials: [], turns: [] },
        { id: 'only-materials', materials: [{ jobId: 'j9', title: '只加了素材' }], turns: [] },
        'garbage',
      ],
    })
    expect(conversations.map((item) => item.id)).toEqual(['c1', 'only-materials'])
    expect(conversations[0]).toMatchObject({ id: 'c1', title: '黄金 走势', createdAt: 10, updatedAt: 10 })
    expect(conversations[0].materials).toEqual([
      { jobId: 'j1', title: '笔记一', url: 'https://www.xiaohongshu.com/explore/1', parser: 'dot', batchId: 'b1', state: 'ready' },
      { jobId: 'j2', title: 'https://www.xiaohongshu.com/explore/2', url: 'https://www.xiaohongshu.com/explore/2', parser: 'model', state: 'failed', error: '解析没有完成' },
    ])
    expect(conversations[0].turns).toEqual([
      turn({
        id: 't1', question: '第一问', answer: '答[1]', startedAt: 10, costCny: 0.02,
        materials: [{ n: 1, jobId: 'j1', title: '笔记一', url: 'u1', parser: 'dot' }],
        skipped: [{ jobId: 'j3', title: '没笔记', reason: '没有笔记' }],
        otherLinks: ['https://www.bilibili.com/video/BV1'],
      }),
      turn({ id: 't3', question: '出错的', state: 'error', error: '爪爪这次没有答出来', startedAt: 20 }),
    ])
  })

  it('关应用时还在等解析或在答的一问读回来是已停止;还在解析的素材照旧是解析中', () => {
    const [conversation] = readAgentHistory({
      version: 1,
      conversations: [{
        id: 'c',
        materials: [{ jobId: 'j', title: 'https://xhslink.com/a', url: 'https://xhslink.com/a', parser: 'dot', state: 'parsing' }],
        turns: [
          { id: 'a', question: '等解析', state: 'parsing', step: '正在解析小红书链接', startedAt: 1 },
          { id: 'b', question: '在答', state: 'running', answer: '一半', startedAt: 2 },
        ],
      }],
    })
    expect(conversation.materials[0].state).toBe('parsing')
    expect(conversation.turns.map((item) => [item.state, item.step])).toEqual([['stopped', ''], ['stopped', '']])
  })

  it('不是存档格式时返回空数组;存档读回来一样', () => {
    expect(readAgentHistory(null)).toEqual([])
    expect(readAgentHistory({ version: 1 })).toEqual([])
    const conversation: AgentConversation = {
      id: 'c', title: '', createdAt: 1, updatedAt: 2,
      materials: [{ jobId: 'j', title: '笔记', url: 'u', parser: 'model', state: 'ready' }],
      turns: [turn({ id: 't', question: 'q', answer: 'a', startedAt: 1, finishedAt: 3, costCny: 0.01 })],
    }
    expect(readAgentHistory(JSON.parse(JSON.stringify(serializeAgentHistory([conversation]))))).toEqual([conversation])
  })
})

describe('agentConversationTitle', () => {
  it('起过名字用名字,否则用第一条素材,都没有用第一问', () => {
    const material = (title: string) => ({ jobId: title, title, url: '', parser: 'dot' as const, state: 'ready' as const })
    expect(agentConversationTitle({ title: '改过的', materials: [material('笔记一')], turns: [] })).toBe('改过的')
    expect(agentConversationTitle({ title: '', materials: [material('笔记一'), material('笔记二'), material('笔记三')], turns: [] })).toBe('笔记一 等 3 条')
    expect(agentConversationTitle({ title: '', materials: [material('笔记一')], turns: [] })).toBe('笔记一')
    expect(agentConversationTitle({ title: '', materials: [], turns: [turn({ question: '最近有什么新说法' })] })).toBe('最近有什么新说法')
    expect(agentConversationTitle({ title: '', materials: [], turns: [] })).toBe('新对话')
  })
})

describe('agentConversationMarkdown', () => {
  it('每问一节:问题、回答、这一问用上的素材;没答出来的只留问题', () => {
    const markdown = agentConversationMarkdown({
      id: 'c', title: '', createdAt: 0, updatedAt: 0, materials: [],
      turns: [
        turn({
          question: '提炼这些笔记', answer: '结论[1]',
          materials: [{ n: 1, jobId: 'j1', title: '标题 [含括号]', url: 'https://www.xiaohongshu.com/explore/1', parser: 'dot' }],
        }),
        turn({ question: '出错的', state: 'error', error: '失败' }),
      ],
    })
    expect(markdown).toBe([
      '## 提炼这些笔记',
      '结论[1]',
      '素材：\n1. [标题 \\[含括号\\]](https://www.xiaohongshu.com/explore/1)',
      '## 出错的',
    ].join('\n\n'))
  })
})

describe('createHostAgentHistoryPersistence', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('读写宿主的 /agent/history;出错时带上宿主的说明和 reasonCode', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') return new Response(JSON.stringify({ ok: true }), { status: 200 })
      return new Response(JSON.stringify({ exists: true, history: { version: 1, conversations: [] } }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    const persistence = createHostAgentHistoryPersistence('http://127.0.0.1:43117/')
    await expect(persistence.load()).resolves.toEqual({ exists: true, history: { version: 1, conversations: [] } })
    await persistence.save({ version: 1, conversations: [] })
    expect(fetchMock.mock.calls.map(([url, init]) => [url, init?.method ?? 'GET'])).toEqual([
      ['http://127.0.0.1:43117/agent/history', 'GET'],
      ['http://127.0.0.1:43117/agent/history', 'PUT'],
    ])

    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ error: '爪爪对话记录不是合法的格式', reasonCode: 'agent-history-invalid' }), { status: 400 }))
    await expect(persistence.save({ version: 1, conversations: [] })).rejects.toMatchObject({
      summary: '爪爪对话记录不是合法的格式', status: 400, reasonCode: 'agent-history-invalid',
    })
  })
})
