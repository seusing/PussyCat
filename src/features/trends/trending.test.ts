import { fetchTrending, hasTrending, rankTrending, type TrendingWord } from './trending'

const word = (term: string, patch: Partial<TrendingWord> = {}): TrendingWord => ({ term, start: 1000, volume: 1000, growth: 100, categories: [4], ...patch })

afterEach(() => vi.unstubAllGlobals())

test('排序:搜索量大的在前,同一档里涨得多的在前,再按开始得晚的在前', () => {
  const words = [word('a'), word('b', { volume: 5000 }), word('c', { growth: 500 }), word('d', { start: 2000 })]
  expect(rankTrending(words).map((item) => item.term)).toEqual(['b', 'c', 'd', 'a'])
})

test('按开始时间和分类筛,结束时刻不算在内', () => {
  const words = [word('早', { start: 10 }), word('中', { start: 20, categories: [17, 4] }), word('晚', { start: 30 })]
  expect(rankTrending(words, { from: 20, to: 30 }).map((item) => item.term)).toEqual(['中'])
  expect(rankTrending(words, { category: 17 }).map((item) => item.term)).toEqual(['中'])
})

test('全球和中国没有「时下流行」', () => {
  expect([hasTrending('US'), hasTrending('HK'), hasTrending(''), hasTrending('CN')]).toEqual([true, true, false, false])
})

test('取榜:坏掉的条目跳过;失败按原因说明', async () => {
  const reply = (body: unknown, status = 200) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })))
  reply({ trends: [word('a'), { term: 'x' }, null] })
  expect(await fetchTrending('http://127.0.0.1:5000', 'US', 24)).toEqual([word('a')])
  expect(fetch).toHaveBeenCalledWith('http://127.0.0.1:5000/trends/trending?geo=US&hours=24', { cache: 'no-store' })
  reply({ reasonCode: 'network' }, 502)
  await expect(fetchTrending(undefined, 'US', 24)).rejects.toThrow('连不上 Google 趋势，检查网络或代理后重试')
})
