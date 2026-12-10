import type { DoneEvent, HostBridge, RunRequest } from '../../host/types'
import { HostRequestError } from '../../host/errors'
import type { TrendsQuery } from './trendsProtocol'
import { RECENT_LIMIT, resetTrendsForTests, selectShown, useTrends } from './trendsStore'

const QUERY: TrendsQuery = { keywords: ['露营'], geo: '', time: 'today 5-y', property: 'web' }

function rowFor(query: TrendsQuery) {
  return {
    ...query,
    url: 'https://trends.google.com/explore',
    timeline: [{ time: 1793491200, end: 1796083200, values: query.keywords.map(() => 40) }],
    regions: [],
    related: [],
  }
}

function fakeHost() {
  const started: RunRequest[] = []
  const cancelled: string[] = []
  const host: HostBridge = {
    startCommand: vi.fn(async (request: RunRequest) => {
      started.push(request)
      return { runId: request.runId }
    }),
    cancelCommand: vi.fn(async (runId: string) => { cancelled.push(runId) }),
    onOutput: () => () => {},
    onDone: () => () => {},
  }
  return { host, started, cancelled }
}

const done = (runId: string, patch: Partial<DoneEvent>): DoneEvent => ({ runId, at: 1_700_000_000_000, outcome: 'success', ...patch })

/** 跑一条查询并让它成功 */
function finish(query: TrendsQuery, started: RunRequest[]) {
  useTrends.getState().run(query)
  const { runId } = started[started.length - 1]
  useTrends.getState().handleDone(done(runId, { result: [rowFor(query)] }))
  return runId
}

beforeEach(() => {
  localStorage.clear()
  resetTrendsForTests()
})

test('查询:run id 带 trends: 前缀,命令和参数对得上;同一时间只跑一条', () => {
  const { host, started } = fakeHost()
  useTrends.getState().bindHost(host)
  useTrends.getState().run({ keywords: ['露营', '徒步'], geo: 'JP', time: 'today 12-m', property: 'web' })
  useTrends.getState().run(QUERY)
  expect(started).toHaveLength(1)
  expect(started[0].runId).toMatch(/^trends:/)
  expect(started[0].commandKey).toBe('google-trends/explore')
  expect(started[0].argv).toEqual(['google-trends', 'explore', '露营,徒步', '--geo', 'JP', '--time', 'today 12-m', '-f', 'json'])
  expect(useTrends.getState().running?.runId).toBe(started[0].runId)
})

test('没接宿主或没有关键词时不查', () => {
  useTrends.getState().run(QUERY)
  expect(useTrends.getState().running).toBeNull()
  const { host, started } = fakeHost()
  useTrends.getState().bindHost(host)
  useTrends.getState().run({ ...QUERY, keywords: [] })
  expect(started).toHaveLength(0)
})

test('查完写进「最近」并显示;刷新后还在', () => {
  const { host, started } = fakeHost()
  useTrends.getState().bindHost(host)
  const runId = finish(QUERY, started)
  const state = useTrends.getState()
  expect(state.running).toBeNull()
  expect(state.recent.map((entry) => entry.id)).toEqual([runId])
  expect(selectShown(state)?.result.keywords).toEqual(['露营'])

  resetTrendsForTests()
  expect(useTrends.getState().recent.map((entry) => entry.id)).toEqual([runId])
  expect(selectShown(useTrends.getState())?.id).toBe(runId)
})

test('同一查询只留最新的一次并排到最前,最多留 10 次', () => {
  const { host, started } = fakeHost()
  useTrends.getState().bindHost(host)
  finish(QUERY, started)
  finish({ ...QUERY, geo: 'US' }, started)
  const again = finish(QUERY, started)
  expect(useTrends.getState().recent.map((entry) => [entry.id === again, entry.result.geo])).toEqual([[true, ''], [false, 'US']])

  for (let index = 0; index < RECENT_LIMIT + 2; index += 1) finish({ ...QUERY, keywords: [`词${index}`] }, started)
  const { recent } = useTrends.getState()
  expect(recent).toHaveLength(RECENT_LIMIT)
  expect(recent[0].result.keywords).toEqual([`词${RECENT_LIMIT + 1}`])
})

test('点「最近」里的一次:直接显示存着的结果,不重新查', () => {
  const { host, started } = fakeHost()
  useTrends.getState().bindHost(host)
  const first = finish(QUERY, started)
  finish({ ...QUERY, geo: 'US' }, started)
  useTrends.getState().show(first)
  expect(selectShown(useTrends.getState())?.id).toBe(first)
  expect(started).toHaveLength(2)
  useTrends.getState().show('no-such-entry')
  expect(selectShown(useTrends.getState())?.id).toBe(first)
})

test('报错:显示命令自己写的说明,重试时清掉;宿主认出来的报错原文放进 ⓘ', () => {
  const { host, started } = fakeHost()
  useTrends.getState().bindHost(host)
  useTrends.getState().run(QUERY)
  useTrends.getState().handleDone(done(started[0].runId, {
    outcome: 'error',
    error: { summary: '命令执行失败', detail: 'COMMAND_EXEC: Google 趋势：查得太频繁，Google 暂时不给数据，隔一小时以上再试' },
  }))
  expect(useTrends.getState().running).toBeNull()
  expect(useTrends.getState().failure).toEqual({ text: 'Google 趋势：查得太频繁，Google 暂时不给数据，隔一小时以上再试', detail: undefined, query: QUERY })
  expect(useTrends.getState().recent).toEqual([])
  useTrends.getState().run(QUERY)
  expect(useTrends.getState().failure).toBeNull()

  // 宿主自己认出来的报错:显示它的 summary,原文放进 ⓘ
  useTrends.getState().handleDone(done(started[1].runId, {
    outcome: 'error',
    error: { summary: '执行超时：网络较慢或页面卡住，稍后重试', detail: 'Timed out after 150000ms' },
  }))
  expect(useTrends.getState().failure).toMatchObject({ text: '执行超时：网络较慢或页面卡住，稍后重试', detail: 'Timed out after 150000ms' })
})

test('结果看不懂算报错;别的运行的结束事件不理', () => {
  const { host, started } = fakeHost()
  useTrends.getState().bindHost(host)
  useTrends.getState().run(QUERY)
  useTrends.getState().handleDone(done('trends:other', { result: [rowFor(QUERY)] }))
  expect(useTrends.getState().running).not.toBeNull()
  useTrends.getState().handleDone(done(started[0].runId, { result: [{ keywords: 'x' }] }))
  expect(useTrends.getState().failure?.text).toBe('Google 趋势：返回的数据看不懂，需要更新爪爪')
})

test('命令报告查询窗口被挡住、又露出来:跟着记下;别的运行和 stdout 不理', () => {
  const { host, started } = fakeHost()
  useTrends.getState().bindHost(host)
  useTrends.getState().run(QUERY)
  const { runId } = started[0]
  const output = (patch: { runId?: string; stream?: 'stdout' | 'stderr'; text: string }) =>
    useTrends.getState().handleOutput({ runId, seq: 1, at: 1, stream: 'stderr', ...patch })

  output({ text: 'google-trends: window-hidden' })
  expect(useTrends.getState().running?.windowHidden).toBe(true)
  output({ text: 'google-trends: window-visible', stream: 'stdout' })
  output({ text: 'google-trends: window-visible', runId: 'trends:other' })
  expect(useTrends.getState().running?.windowHidden).toBe(true)
  output({ text: 'google-trends: window-visible' })
  expect(useTrends.getState().running?.windowHidden).toBe(false)
})

test('桌面壳里:查询窗口被挡住时替用户切到前面,一次查询只切一次;查完切回爪爪', () => {
  const { host, started } = fakeHost()
  const queryWindow = { raise: vi.fn(async () => true), restore: vi.fn(async () => {}) }
  useTrends.getState().bindHost(host)
  useTrends.getState().bindQueryWindow(queryWindow)
  useTrends.getState().run(QUERY)
  const { runId } = started[0]
  const output = (text: string) => useTrends.getState().handleOutput({ runId, seq: 1, at: 1, stream: 'stderr', text })

  output('google-trends: window-hidden')
  output('google-trends: window-visible')
  output('google-trends: window-hidden')
  expect(queryWindow.raise).toHaveBeenCalledTimes(1)
  expect(useTrends.getState().running?.windowHidden).toBe(true)
  useTrends.getState().handleDone(done(runId, { result: [rowFor(QUERY)] }))
  expect(queryWindow.restore).toHaveBeenCalledTimes(1)

  // 没切过就不切回来
  finish(QUERY, started)
  expect(queryWindow.restore).toHaveBeenCalledTimes(1)
})

test('停止:取消那条运行,取消后的结束事件不算报错', () => {
  const { host, started, cancelled } = fakeHost()
  useTrends.getState().bindHost(host)
  useTrends.getState().run(QUERY)
  useTrends.getState().stop()
  expect(cancelled).toEqual([started[0].runId])
  useTrends.getState().handleDone(done(started[0].runId, { outcome: 'cancelled' }))
  expect(useTrends.getState().running).toBeNull()
  expect(useTrends.getState().failure).toBeNull()
})

test('宿主拒绝启动:显示它的说明', async () => {
  const { host } = fakeHost()
  host.startCommand = vi.fn(async () => { throw new HostRequestError('同时运行的任务太多，请稍后再试', 'busy', 429) })
  useTrends.getState().bindHost(host)
  useTrends.getState().run(QUERY)
  await vi.waitFor(() => expect(useTrends.getState().failure).toMatchObject({ text: '同时运行的任务太多，请稍后再试', detail: 'busy' }))
  expect(useTrends.getState().running).toBeNull()
})

test('存档坏了就当没有', () => {
  localStorage.setItem('zhuazhua:trends:v1', '{"recent":[{"id":"a","at":1,"result":{"keywords":[]}}]}')
  resetTrendsForTests()
  expect(useTrends.getState().recent).toEqual([])
  localStorage.setItem('zhuazhua:trends:v1', 'not json')
  resetTrendsForTests()
  expect(useTrends.getState().recent).toEqual([])
})
