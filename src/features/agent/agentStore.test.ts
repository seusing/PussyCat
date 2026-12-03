import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VkAgentTurn } from '../../host/vkClient'
import type { AgentHistoryFile } from './agentHistory'
import {
  REFINE_QUESTION, connectAgentHistory, resetAgentForTests, selectActiveConversation, useAgent,
} from './agentStore'

const BASE = 'http://host.test'

type Recorded = { method: string; path: string; body?: Record<string, unknown> }

/**
 * 假的本地服务:按路径回应引擎的几个接口,记下每个请求。
 * 测试直接改 turns / jobs 里的状态,模拟引擎往前走。
 */
function fakeEngine() {
  const turns = new Map<string, VkAgentTurn>()
  const jobs = new Map<string, { status: string; title?: string; error?: string }>()
  const requests: Recorded[] = []
  const failNext = new Map<string, { status: number; body: unknown }>()
  let turnCount = 0
  let jobCount = 0
  const reply = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as unknown as Response
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    expect(url.origin).toBe(BASE)
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : undefined
    const path = `${url.pathname}${url.search}`
    requests.push({ method, path, ...(body ? { body } : {}) })
    const failure = failNext.get(`${method} ${url.pathname}`)
    if (failure) {
      failNext.delete(`${method} ${url.pathname}`)
      return reply(failure.body, failure.status)
    }
    if (method === 'POST' && url.pathname === '/vk/v1/agent/turns') {
      const id = `turn-${++turnCount}`
      turns.set(id, { turn_id: id, status: 'running', step: '读取素材', text: '', materials: [], skipped: [], cost_cny: null, error: null })
      return reply({ turn_id: id }, 202)
    }
    const turnMatch = /^\/vk\/v1\/agent\/turns\/([^/]+)(\/cancel)?$/.exec(url.pathname)
    if (turnMatch) {
      const turn = turns.get(turnMatch[1])
      if (!turn) return reply({ error: '没有这一问' }, 404)
      if (turnMatch[2]) {
        turn.status = 'cancelled'
        return reply({ cancelled: true })
      }
      return reply({ ...turn })
    }
    if (method === 'POST' && url.pathname === '/vk/v1/jobs') {
      const id = `job-${++jobCount}`
      jobs.set(id, { status: 'running' })
      return reply({ job_id: id, kind: 'video' }, 202)
    }
    const jobMatch = /^\/vk\/v1\/jobs\/([^/]+)$/.exec(url.pathname)
    if (jobMatch) {
      const job = jobs.get(jobMatch[1])
      if (!job) return reply({ error: '没有这条任务' }, 404)
      return reply({ job_id: jobMatch[1], kind: 'video', submitted_at: '', finished_at: null, parent_job_id: null, cache_bypass: false, ...job })
    }
    return reply({ error: `没有接这个接口:${method} ${path}` }, 500)
  }))
  const posted = (path: string) => requests.filter((request) => request.method === 'POST' && request.path === path)
  const turn = (id: string) => {
    const found = turns.get(id)
    if (!found) throw new Error(`没有 ${id}`)
    return found
  }
  return { turns, jobs, requests, failNext, posted, turn }
}

// 让已经到期的计时器和挂着的 Promise 都走完
const settle = () => vi.advanceTimersByTimeAsync(0)
const tick = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms)
  await settle()
}
const active = () => {
  const conversation = selectActiveConversation(useAgent.getState())
  if (!conversation) throw new Error('没有正在看的对话')
  return conversation
}
const lastTurn = () => active().turns[active().turns.length - 1]

beforeEach(() => {
  vi.useFakeTimers()
  resetAgentForTests()
  useAgent.setState({ baseUrl: BASE })
})

afterEach(() => {
  resetAgentForTests()
  vi.useRealTimers()
})

describe('提问与轮询', () => {
  it('每 400ms 取一次回答,正文整段替换;答完记下素材和费用,放开输入框,不再轮询', async () => {
    const engine = fakeEngine()
    useAgent.getState().ask('最近大家怎么看黄金')
    expect(lastTurn()).toMatchObject({ question: '最近大家怎么看黄金', state: 'running' })
    expect(useAgent.getState().live).not.toBeNull()
    await settle()
    expect(engine.posted('/vk/v1/agent/turns').map((request) => request.body)).toEqual([{ question: '最近大家怎么看黄金' }])

    engine.turn('turn-1').text = '有人看涨'
    await tick(400)
    expect(lastTurn()).toMatchObject({ answer: '有人看涨', step: '读取素材', state: 'running' })

    Object.assign(engine.turn('turn-1'), {
      text: '有人看涨，也有人看跌[1]',
      status: 'done',
      cost_cny: 0.02,
      materials: [{ n: 1, job_id: 'j1', title: '黄金笔记', url: 'https://www.xiaohongshu.com/explore/1', parser: 'dot' }],
    })
    await tick(400)
    expect(lastTurn()).toMatchObject({
      answer: '有人看涨，也有人看跌[1]',
      state: 'done',
      costCny: 0.02,
      materials: [{ n: 1, jobId: 'j1', title: '黄金笔记', url: 'https://www.xiaohongshu.com/explore/1', parser: 'dot' }],
    })
    expect(lastTurn().finishedAt).toEqual(expect.any(Number))
    expect(useAgent.getState().live).toBeNull()

    const count = engine.requests.length
    await tick(2000)
    expect(engine.requests).toHaveLength(count)
  })

  it('第一问没带素材:引擎检索到的记成对话素材,追问带上它们和之前的问答', async () => {
    const engine = fakeEngine()
    useAgent.getState().ask('有哪些讲黄金的')
    await settle()
    Object.assign(engine.turn('turn-1'), {
      status: 'done',
      text: '有两条[1][2]',
      materials: [
        { n: 1, job_id: 'j1', title: '甲', url: 'u1', parser: 'dot' },
        { n: 2, job_id: 'j2', title: '乙', url: 'u2', parser: 'model' },
      ],
    })
    await tick(400)
    expect(active().materials).toEqual([
      { jobId: 'j1', title: '甲', url: 'u1', parser: 'dot', state: 'ready' },
      { jobId: 'j2', title: '乙', url: 'u2', parser: 'model', state: 'ready' },
    ])

    useAgent.getState().ask('第二条说了什么')
    await settle()
    expect(engine.posted('/vk/v1/agent/turns')[1].body).toEqual({
      question: '第二条说了什么',
      job_ids: ['j1', 'j2'],
      history: [{ question: '有哪些讲黄金的', answer: '有两条[1][2]' }],
    })
  })

  it('引擎说失败:这一问显示引擎给的原因;提问被拒(400)显示拒绝的原因', async () => {
    const engine = fakeEngine()
    useAgent.getState().ask('第一问')
    await settle()
    Object.assign(engine.turn('turn-1'), { status: 'failed', error: '模型额度用完了' })
    await tick(400)
    expect(lastTurn()).toMatchObject({ state: 'error', error: '模型额度用完了' })
    expect(useAgent.getState().live).toBeNull()

    engine.failNext.set('POST /vk/v1/agent/turns', { status: 400, body: { error: 'job_ids 最多 12 个' } })
    useAgent.getState().ask('第二问')
    await settle()
    expect(lastTurn()).toMatchObject({ question: '第二问', state: 'error', error: 'job_ids 最多 12 个' })
    expect(useAgent.getState().live).toBeNull()
  })

  it('轮询时引擎说没有这一问(重启过):这一问结束并说明', async () => {
    const engine = fakeEngine()
    useAgent.getState().ask('问')
    await settle()
    engine.turns.clear()
    await tick(400)
    expect(lastTurn()).toMatchObject({ state: 'error', error: '解析引擎重启过，这一问没有答完' })
    expect(useAgent.getState().live).toBeNull()
  })

  it('停止:界面立刻定格、放开输入框,并叫引擎停下;之后不再轮询', async () => {
    const engine = fakeEngine()
    useAgent.getState().ask('问')
    await settle()
    engine.turn('turn-1').text = '答到一半'
    await tick(400)

    useAgent.getState().stop()
    expect(lastTurn()).toMatchObject({ state: 'stopped', answer: '答到一半' })
    expect(useAgent.getState().live).toBeNull()
    await settle()
    expect(engine.posted('/vk/v1/agent/turns/turn-1/cancel')).toHaveLength(1)

    const count = engine.requests.length
    await tick(2000)
    expect(engine.requests).toHaveLength(count)
  })

  it('提问还在路上就点了停止:拿到 turn_id 后叫引擎停下,不轮询', async () => {
    const engine = fakeEngine()
    useAgent.getState().ask('问')
    useAgent.getState().stop()
    await settle()
    expect(engine.posted('/vk/v1/agent/turns/turn-1/cancel')).toHaveLength(1)
    await tick(2000)
    expect(engine.requests.filter((request) => request.method === 'GET')).toEqual([])
    expect(lastTurn().state).toBe('stopped')
  })

  it('重新生成:去掉最后一问,把同一个问题再问一次', async () => {
    const engine = fakeEngine()
    useAgent.getState().ask('问')
    await settle()
    Object.assign(engine.turn('turn-1'), { status: 'done', text: '旧回答' })
    await tick(400)
    const before = lastTurn().id

    useAgent.getState().regenerate()
    expect(active().turns).toHaveLength(1)
    expect(lastTurn()).toMatchObject({ question: '问', answer: '', state: 'running' })
    expect(lastTurn().id).not.toBe(before)
    await settle()
    expect(engine.posted('/vk/v1/agent/turns').map((request) => request.body)).toEqual([{ question: '问' }, { question: '问' }])
  })
})

describe('贴链接', () => {
  it('小红书链接逐条提交点点速览,等都解析完再问;其他平台的链接不提交', async () => {
    const engine = fakeEngine()
    useAgent.getState().ask('这两篇说的靠谱吗 https://www.xiaohongshu.com/explore/aaa https://xhslink.com/b https://www.bilibili.com/video/BV1')
    await settle()

    const submitted = engine.posted('/vk/v1/jobs').map((request) => request.body ?? {})
    expect(submitted.map((body) => body.source)).toEqual(['https://www.xiaohongshu.com/explore/aaa', 'https://xhslink.com/b'])
    for (const body of submitted) {
      expect(body).toMatchObject({ preset: 'quick-summary', provider_profile: 'xiaohongshu_dot', user_metadata: { processing_strategy: 'auto' } })
    }
    expect(submitted[0].batch_id).toEqual(expect.any(String))
    expect(submitted[1].batch_id).toBe(submitted[0].batch_id)
    expect(submitted[1].idempotency_key).not.toBe(submitted[0].idempotency_key)
    expect(submitted[1].client_job_id).not.toBe(submitted[0].client_job_id)
    expect(active().materials.map((item) => [item.jobId, item.state, item.parser])).toEqual([['job-1', 'parsing', 'dot'], ['job-2', 'parsing', 'dot']])
    expect(lastTurn()).toMatchObject({
      question: '这两篇说的靠谱吗', state: 'parsing', step: '正在解析小红书链接', otherLinks: ['https://www.bilibili.com/video/BV1'],
    })

    // 一条解析完、另一条还在跑:先不问
    Object.assign(engine.jobs.get('job-1') ?? {}, { status: 'done', title: '笔记甲' })
    await tick(2000)
    expect(active().materials[0]).toMatchObject({ state: 'ready', title: '笔记甲' })
    expect(engine.posted('/vk/v1/agent/turns')).toEqual([])

    Object.assign(engine.jobs.get('job-2') ?? {}, { status: 'failed', error: '笔记已删除' })
    await tick(2000)
    expect(active().materials[1]).toMatchObject({ state: 'failed', error: '笔记已删除' })
    expect(engine.posted('/vk/v1/agent/turns').map((request) => request.body)).toEqual([{ question: '这两篇说的靠谱吗', job_ids: ['job-1'] }])
    expect(lastTurn().state).toBe('running')
  })

  it('只贴小红书链接问的是「提炼」;链接都没解析成功时不问模型', async () => {
    const engine = fakeEngine()
    useAgent.getState().ask('https://www.xiaohongshu.com/explore/aaa')
    await settle()
    expect(lastTurn()).toMatchObject({ question: REFINE_QUESTION, state: 'parsing' })
    expect(active().title).toBe('')

    Object.assign(engine.jobs.get('job-1') ?? {}, { status: 'failed', error: '' })
    await tick(2000)
    expect(active().materials[0]).toMatchObject({ state: 'failed', error: '解析没有完成' })
    expect(lastTurn()).toMatchObject({ state: 'error', error: '素材都没解析成功，没有能分析的内容' })
    expect(engine.posted('/vk/v1/agent/turns')).toEqual([])
    expect(useAgent.getState().live).toBeNull()
  })

  it('等解析时删掉那条素材:剩下的都好了就接着问', async () => {
    const engine = fakeEngine()
    useAgent.getState().addMaterials([{ jobId: 'j0', title: '已有的', url: 'u0', parser: 'model' }])
    useAgent.getState().ask('一起看看 https://www.xiaohongshu.com/explore/aaa')
    await settle()
    expect(lastTurn().state).toBe('parsing')

    useAgent.getState().removeMaterial('job-1')
    await settle()
    expect(engine.posted('/vk/v1/agent/turns').map((request) => request.body)).toEqual([{ question: '一起看看', job_ids: ['j0'] }])
  })

  it('只贴了其他平台的链接:不提交、不问模型,这一问提示去视频解析', async () => {
    const engine = fakeEngine()
    useAgent.getState().ask('https://www.bilibili.com/video/BV1')
    await settle()
    expect(engine.requests).toEqual([])
    expect(lastTurn()).toMatchObject({
      question: 'https://www.bilibili.com/video/BV1', state: 'done', otherLinks: ['https://www.bilibili.com/video/BV1'],
    })
    expect(useAgent.getState().live).toBeNull()
  })

  it('贴的链接加上已有素材超过 12 条:一条都不提交,这一问直接说明', async () => {
    const engine = fakeEngine()
    useAgent.getState().addMaterials(Array.from({ length: 11 }, (_, index) => ({ jobId: `j${index}`, title: `素材${index}`, url: `u${index}`, parser: 'dot' as const })))
    useAgent.getState().ask('再加两篇 https://www.xiaohongshu.com/explore/aaa https://www.xiaohongshu.com/explore/bbb')
    await settle()
    expect(engine.requests).toEqual([])
    expect(lastTurn()).toMatchObject({ state: 'error', error: '一段对话最多 12 条素材，这次贴的链接放不下' })
    expect(useAgent.getState().live).toBeNull()
  })
})

describe('对话记录', () => {
  it('接上宿主时读回记录,还在解析的素材接着等结果;改动停下来 800ms 后整份写回', async () => {
    const engine = fakeEngine()
    engine.jobs.set('j2', { status: 'done', title: '乙' })
    const saved: AgentHistoryFile[] = []
    const persistence = {
      load: vi.fn(async () => ({
        exists: true,
        history: {
          version: 1,
          conversations: [{
            id: 'c1', title: '', createdAt: 1, updatedAt: 1,
            materials: [
              { jobId: 'j1', title: '甲', url: 'u1', parser: 'dot', state: 'ready' },
              { jobId: 'j2', title: 'u2', url: 'u2', parser: 'dot', state: 'parsing' },
            ],
            turns: [{ id: 't1', question: '问', answer: '答到一半', state: 'running', startedAt: 1 }],
          }],
        },
      })),
      save: vi.fn(async (file: AgentHistoryFile) => { saved.push(file) }),
    }
    connectAgentHistory(persistence, BASE)
    expect(useAgent.getState().history.phase).toBe('loading')
    await settle()
    expect(useAgent.getState().history.phase).toBe('ready')
    const [conversation] = useAgent.getState().conversations
    expect(conversation.turns[0]).toMatchObject({ answer: '答到一半', state: 'stopped' })
    expect(conversation.materials[1]).toMatchObject({ jobId: 'j2', state: 'ready', title: '乙' })
    // 读回来的那一份不立刻写;接着等到的解析结果是改动,照常写回
    await tick(800)
    expect(saved).toHaveLength(1)

    useAgent.getState().renameConversation('c1', '黄金')
    await tick(799)
    expect(saved).toHaveLength(1)
    await tick(1)
    expect(saved).toHaveLength(2)
    expect(saved[1]).toMatchObject({ version: 1, conversations: [{ id: 'c1', title: '黄金' }] })
  })

  it('读取完成前不写;读失败也不写,等重试', async () => {
    fakeEngine()
    const persistence = {
      load: vi.fn(async () => { throw new Error('宿主没响应') }),
      save: vi.fn(async () => {}),
    }
    connectAgentHistory(persistence, BASE)
    useAgent.getState().addMaterials([{ jobId: 'j1', title: '甲', url: 'u1', parser: 'dot' }])
    await tick(5000)
    expect(useAgent.getState().history).toEqual({ phase: 'error', error: '读取爪爪对话记录失败：宿主没响应' })
    expect(persistence.save).not.toHaveBeenCalled()

    persistence.load.mockResolvedValueOnce({ exists: false, history: null } as never)
    useAgent.getState().retryHistory()
    await settle()
    // 读回期间新建的对话留着,并写回去
    expect(useAgent.getState().conversations.map((item) => item.materials[0]?.jobId)).toEqual(['j1'])
    await tick(0)
    expect(persistence.save).toHaveBeenCalledTimes(1)
  })
})
