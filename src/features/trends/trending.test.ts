import { categoryShares, fetchTrending, hasTrending, rankTrending, startBands, volumeBands, type TrendingWord } from './trending'

const word = (term: string, patch: Partial<TrendingWord> = {}): TrendingWord => ({ term, start: 1000, volume: 1000, growth: 100, categories: [4], ...patch })

afterEach(() => vi.unstubAllGlobals())

test('排序:搜索量大的在前,同一档里涨得多的在前,再按开始得晚的在前', () => {
  const words = [word('a'), word('b', { volume: 5000 }), word('c', { growth: 500 }), word('d', { start: 2000 })]
  expect(rankTrending(words).map((item) => item.term)).toEqual(['b', 'c', 'd', 'a'])
})

test('按开始时间筛,结束时刻不算在内', () => {
  const words = [word('早', { start: 10 }), word('中', { start: 20 }), word('晚', { start: 30 })]
  expect(rankTrending(words, { from: 20, to: 30 }).map((item) => item.term)).toEqual(['中'])
})

const inCategories = (...counts: Array<[number, number]>) =>
  counts.flatMap(([id, count]) => Array.from({ length: count }, (_, index) => word(`${id}-${index}`, { categories: [id, 4] })))

test('分类占比:每个词只算第一个分类;最多的五类各有颜色,剩下的和 Google 的「其他」没有', () => {
  const shares = categoryShares(inCategories([11, 5], [4, 6], [17, 4], [10, 2], [3, 1], [20, 1], [6, 1]))
  expect(shares.map(({ label, ratio, color }) => [label, ratio, color])).toEqual([
    ['体育', 0.2, 0], ['娱乐', 0.3, 1], ['法律与政府', 0.1, 2], ['商业与金融', 0.05, 3], ['气候', 0.05, 4],
    ['其他', 0.25, null], ['游戏', 0.05, null],
  ])
})

test('别的分类挤进前五:用空出来的颜色,原来那几类的颜色不变', () => {
  const shares = categoryShares(inCategories([14, 9], [4, 5], [17, 4], [6, 3], [10, 2], [3, 1]))
  expect(shares.map(({ label, color }) => [label, color])).toEqual([
    ['体育', 0], ['娱乐', 1], ['法律与政府', 2], ['政治', 3], ['游戏', 4], ['商业与金融', null],
  ])
})

test('没有分类或分类不认识的词算「其他」', () => {
  const shares = categoryShares([word('a', { categories: [] }), word('b', { categories: [99] }), word('c')])
  expect(shares.map(({ label }) => label)).toEqual(['娱乐', '其他'])
})

test('搜索量分五段,从多到少;没有词的一段不列,各段留着自己的序号', () => {
  const words = [2_000_000, 1_000_000, 500_000, 20_000, 500].map((volume) => word('a', { volume }))
  expect(volumeBands(words)).toEqual([
    { step: 0, label: '100万以上', ratio: 0.4 },
    { step: 1, label: '10万–100万', ratio: 0.2 },
    { step: 2, label: '1万–10万', ratio: 0.2 },
    { step: 4, label: '1000 以下', ratio: 0.2 },
  ])
})

test('开始火的时间按榜的长短分四段', () => {
  const now = 1_798_000_000_000
  const ago = (...hours: number[]) => hours.map((count) => word('a', { start: now / 1000 - count * 3600 }))
  expect(startBands(ago(1, 30, 60, 160), 168, now).map(({ label }) => label)).toEqual(['24 小时内', '1–2 天前', '2–4 天前', '4–7 天前'])
  expect(startBands(ago(0.5, 0.9, 3.5, 4.1), 4, now)).toEqual([{ step: 0, label: '1 小时内', ratio: 0.5 }, { step: 3, label: '3–4 小时前', ratio: 0.5 }])
})

test('全球和中国没有「时下流行」', () => {
  expect([hasTrending('US'), hasTrending('HK'), hasTrending(''), hasTrending('CN')]).toEqual([true, true, false, false])
})

test('取榜:坏掉的条目跳过;失败按原因说明', async () => {
  const reply = (body: unknown, status = 200) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })))
  reply({ trends: [word('a'), { ...word('b'), categories: undefined }, null] })
  expect(await fetchTrending('http://127.0.0.1:5000', 'US', 24)).toEqual([word('a')])
  expect(fetch).toHaveBeenCalledWith('http://127.0.0.1:5000/trends/trending?geo=US&hours=24', { cache: 'no-store' })
  reply({ reasonCode: 'network' }, 502)
  await expect(fetchTrending(undefined, 'US', 24)).rejects.toThrow('连不上 Google 趋势，检查网络或代理后重试')
})
