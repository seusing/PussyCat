// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { TrendingNowError, fetchTrendingNow, parseTrendingPage } from './trending-now.mjs'

// 2026-12-24 榜单页里的两行(相关的词只留几个),外加页面里别的数据块
const ROWS = [
  ['christmas 2026', null, 'US', [1797986400], null, null, 5000000, null, 1000, ['christmas 2026', 'christmas eve'], [20, 11], [[1, 'en', 'US']], 'christmas 2026'],
  ['patriots vs chiefs', null, 'US', [1797813000], [1798080600], null, 1000000, null, 1000, ['patriots vs chiefs'], [17], [], 'patriots vs chiefs'],
]
const pageOf = (data) => `<html><script nonce="x">AF_initDataCallback({key: 'ds:1', hash: '1', data:[["x"]], sideChannel: {}});</script>`
  + `<script class="ds:0" nonce="x">AF_initDataCallback({key: 'ds:0', hash: '2', data:${JSON.stringify(data)}, sideChannel: {}});</script></html>`
const reply = (body, status = 200) => vi.fn(async () => new Response(body, { status }))

describe('parseTrendingPage', () => {
  it('取出词、开始时间、搜索量档位、涨幅和分类', () => {
    expect(parseTrendingPage(pageOf([null, ROWS]))).toEqual([
      { term: 'christmas 2026', start: 1797986400, volume: 5000000, growth: 1000, categories: [20, 11] },
      { term: 'patriots vs chiefs', start: 1797813000, volume: 1000000, growth: 1000, categories: [17] },
    ])
  })

  it('没有榜单的地区是空的;页面里找不到数据就报看不懂', () => {
    expect(parseTrendingPage(pageOf([null, null]))).toEqual([])
    expect(() => parseTrendingPage('<html></html>')).toThrow(TrendingNowError)
  })
})

describe('fetchTrendingNow', () => {
  it('按地区和时长取公开网页,走系统代理', async () => {
    const fetchImpl = reply(pageOf([null, ROWS]))
    const { trends } = await fetchTrendingNow('US', 168, { fetchImpl, proxy: () => 'http://127.0.0.1:7890' })
    expect(trends).toHaveLength(2)
    expect(fetchImpl).toHaveBeenCalledWith('https://trends.google.com/trending?geo=US&hours=168&hl=zh-CN', { signal: expect.any(AbortSignal) }, 'http://127.0.0.1:7890')
  })

  it.each([
    ['US', 720, reply(''), 400, 'invalid-query'],
    ['', 24, reply(''), 400, 'invalid-query'],
    ['US', 24, vi.fn(async () => { throw new TypeError('fetch failed') }), 502, 'network'],
    ['US', 24, reply('', 429), 429, 'rate-limited'],
    ['US', 24, reply('', 500), 502, 'unreadable'],
  ])('geo %s、%s 小时失败时给 reasonCode', async (geo, hours, fetchImpl, statusCode, reasonCode) => {
    const error = await fetchTrendingNow(geo, hours, { fetchImpl, proxy: () => undefined }).catch((reason) => reason)
    expect(error).toMatchObject({ statusCode, reasonCode })
  })
})
