import { chartKey, resetChartsForTests, useCharts, type ChartPiece } from './chartsStore'
import type { ChartSource } from './trendsCharts'
import type { TrendsQuery } from './trendsProtocol'
import { dayOf } from './trendsTime'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const queryOf = (word: string, time = 'now 7-d'): TrendsQuery => ({ keywords: [word], geo: 'US', time, property: 'web' })
const curve = (word: string, time?: string): ChartPiece => ({ kind: 'timeline', query: queryOf(word, time) })

/** 每张图表都等 give / refuse 才有结果;calls 是按先后开过的 */
function fakeSource() {
  const calls: string[] = []
  const waiting: Array<{ give: (value: number) => void; refuse: (text: string) => void }> = []
  const source: ChartSource = {
    timeline: ({ keywords, time }) => {
      calls.push(`${keywords.join(',')} ${time}`)
      return new Promise((resolve, reject) => waiting.push({
        give: (value) => resolve([{ time: 0, end: 60, values: [value] }]),
        refuse: (text) => reject(new Error(text)),
      }))
    },
    regions: async () => [],
    related: async ({ keywords: [keyword] }) => ({ keyword: keyword ?? '', top: [], rising: [] }),
  }
  const settle = async (act: (chart: (typeof waiting)[number]) => void) => {
    act(waiting.shift()!)
    await vi.advanceTimersByTimeAsync(0)
  }
  return { source, calls, give: (value: number) => settle((chart) => chart.give(value)), refuse: (text: string) => settle((chart) => chart.refuse(text)) }
}

const charts = () => useCharts.getState()
const valueOf = (piece: ChartPiece) => (charts().charts[chartKey(piece)]?.data as Array<{ values: number[] }> | undefined)?.[0].values[0]

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 30, 12) })
  resetChartsForTests()
})
afterEach(() => vi.useRealTimers())

test('按先后一次取一张;还没接上取数的地方时先记着', async () => {
  const { source, calls, give } = fakeSource()
  charts().want([curve('a'), curve('b')])
  expect(charts().loading).toBeNull()
  charts().bindSource(source)
  expect(calls).toEqual(['a now 7-d'])
  charts().want([curve('a'), curve('b')])
  expect(calls).toHaveLength(1)
  await give(10)
  expect(valueOf(curve('a'))).toBe(10)
  expect(calls).toEqual(['a now 7-d', 'b now 7-d'])
  await give(20)
  expect(charts().loading).toBeNull()
})

test('自定义到今天的一段还在长,过十分钟算旧;过去的一段不算', async () => {
  const { source, calls, give } = fakeSource()
  charts().bindSource(source)
  const page = [curve('a', `2026-12-28 ${dayOf(new Date())}`), curve('a', '2026-12-28 2026-12-28')]
  charts().want(page)
  await give(1)
  await give(2)
  vi.advanceTimersByTime(10 * MINUTE)
  charts().want(page)
  await give(3)
  expect(calls).toHaveLength(3)
  expect(valueOf(page[0])).toBe(3)
})

test('取过的不重取;7 天以内的过十分钟、更长的过 6 小时才算旧', async () => {
  const { source, calls, give } = fakeSource()
  charts().bindSource(source)
  const page = [curve('a'), curve('a', 'today 5-y')]
  charts().want(page)
  await give(1)
  await give(2)
  vi.advanceTimersByTime(10 * MINUTE - 1)
  charts().want(page)
  expect(calls).toHaveLength(2)
  vi.advanceTimersByTime(1)
  charts().want(page)
  expect(calls.slice(2)).toEqual(['a now 7-d'])
  expect(valueOf(page[0])).toBe(1)
  await give(3)
  expect(valueOf(page[0])).toBe(3)
  vi.advanceTimersByTime(6 * HOUR)
  charts().want([page[1]])
  expect(calls.slice(3)).toEqual(['a today 5-y'])
})

test('有一张没取到:后面的先不取;重试时把它排到最后', async () => {
  const { source, calls, give, refuse } = fakeSource()
  charts().bindSource(source)
  charts().want([curve('a'), curve('b'), curve('c')])
  await give(1)
  await refuse('Google 趋势：查得太频繁，隔一会儿再试')
  expect(charts().failure).toEqual({ piece: curve('b'), text: 'Google 趋势：查得太频繁，隔一会儿再试' })
  expect(calls).toEqual(['a now 7-d', 'b now 7-d'])
  charts().retry()
  expect(charts().failure).toBeNull()
  await give(3)
  await give(2)
  expect(calls.slice(2)).toEqual(['c now 7-d', 'b now 7-d'])
  expect(valueOf(curve('b'))).toBe(2)
})

test('取的时候换了一页:取到的照存,没取到也不报错,接着取新的一页', async () => {
  const { source, calls, give, refuse } = fakeSource()
  charts().bindSource(source)
  charts().want([curve('a'), curve('b')])
  charts().want([curve('c')])
  await refuse('打不开')
  expect(charts().failure).toBeNull()
  expect(calls).toEqual(['a now 7-d', 'c now 7-d'])
  charts().want([curve('d')])
  await give(3)
  expect(valueOf(curve('c'))).toBe(3)
  expect(calls.at(-1)).toBe('d now 7-d')
})

test('重新取:这一页的全部再取一次,取到之前留着旧的', async () => {
  const { source, calls, give } = fakeSource()
  charts().bindSource(source)
  charts().want([curve('a'), curve('b')])
  await give(1)
  await give(2)
  charts().reload()
  expect(calls).toHaveLength(3)
  expect([valueOf(curve('a')), valueOf(curve('b'))]).toEqual([1, 2])
  await give(11)
  await give(12)
  expect([valueOf(curve('a')), valueOf(curve('b'))]).toEqual([11, 12])
  expect(calls).toHaveLength(4)
})

test('用 Chrome 查到的存进来:报错清掉,查到的不再取,接着取别的', async () => {
  const { source, calls, refuse } = fakeSource()
  charts().bindSource(source)
  const query: TrendsQuery = { ...queryOf('a'), keywords: ['a', 'b'] }
  const related = (word: string): ChartPiece => ({ kind: 'related', query: { ...query, keywords: [word] } })
  charts().want([{ kind: 'timeline', query }, { kind: 'regions', query }, related('a'), related('b'), curve('c')])
  await refuse('Google 趋势：查得太频繁，隔一会儿再试')
  const words = [{ query: 'x', value: 100, change: 0 }]
  charts().put(query, {
    timeline: [{ time: 0, end: 60, values: [7, 8] }],
    regions: [{ code: 'US-HI', name: '夏威夷', values: [60, 40] }],
    related: [{ keyword: 'b', top: words, rising: [] }],
  })
  expect(charts().failure).toBeNull()
  expect(charts().charts[chartKey({ kind: 'regions', query })].data).toHaveLength(1)
  expect(charts().charts[chartKey(related('a'))].data).toEqual({ keyword: 'a', top: [], rising: [] })
  expect(charts().charts[chartKey(related('b'))].data).toEqual({ keyword: 'b', top: words, rising: [] })
  expect(calls).toEqual(['a,b now 7-d', 'c now 7-d'])
})

test('用 Chrome 查到的热词也存进来', () => {
  const query: TrendsQuery = { keywords: [], geo: 'US', time: 'today 1-m', property: 'web' }
  const words = { keyword: '', top: [{ query: 'weather', value: 100, change: 0 }], rising: [] }
  charts().put(query, { timeline: [], regions: [], related: [words] })
  expect(Object.keys(charts().charts)).toEqual([chartKey({ kind: 'related', query })])
  expect(charts().charts[chartKey({ kind: 'related', query })].data).toEqual(words)
})
