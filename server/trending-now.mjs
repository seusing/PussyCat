// Google 趋势「时下流行」:某个地区最近 4 小时到 7 天里突然火起来的词。整张榜单就在公开网页的 HTML 里,
// 不用登录,也不用开浏览器。装机版没有代理环境变量,所以按系统代理去取(system-proxy.mjs)。
import { proxyFetch } from './proxy-fetch.mjs'
import { systemProxyEnv } from './system-proxy.mjs'

export const TRENDING_HOURS = [4, 24, 48, 168]
const TIMEOUT_MS = 30_000
// 页面把数据放在 AF_initDataCallback 里,ds:0 是榜单
const LIST_DATA = /AF_initDataCallback\(\{key: 'ds:0', hash: '[^']*', data:([\s\S]*?), sideChannel: \{\}\}\);<\/script>/

// reasonCode 是 wire 上的稳定标识,前端只认它。
export class TrendingNowError extends Error {
  constructor(statusCode, reasonCode, message) {
    super(message)
    this.name = 'TrendingNowError'
    this.statusCode = statusCode
    this.reasonCode = reasonCode
  }
}

const unreadable = () => new TrendingNowError(502, 'unreadable', 'Google 趋势的榜单页看不懂')

/**
 * 榜单里的一行:[词, _, 地区, [开始], [结束], _, 搜索量档位, _, 涨幅%, 相关的词, 分类编号, …]。
 * @returns {{ term: string, start: number, volume: number, growth: number, categories: number[] }[]}
 */
export function parseTrendingPage(html) {
  const match = LIST_DATA.exec(html)
  if (!match) throw unreadable()
  let rows
  try {
    rows = JSON.parse(match[1])[1]
  } catch {
    throw unreadable()
  }
  // 这个地区没有榜单时是 null
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => typeof row?.[0] === 'string' && Number.isFinite(row[3]?.[0]) && Number.isFinite(row[6]))
    .map((row) => ({
      term: row[0],
      start: row[3][0],
      volume: row[6],
      growth: Number.isFinite(row[8]) ? row[8] : 0,
      categories: Array.isArray(row[10]) ? row[10] : [],
    }))
}

// 设了代理环境变量时这里是 undefined,proxyFetch 照旧用环境变量
const systemProxy = () => systemProxyEnv().HTTPS_PROXY

export async function fetchTrendingNow(geo, hours, { fetchImpl = proxyFetch, proxy = systemProxy } = {}) {
  if (!/^[A-Z]{2}$/.test(geo) || !TRENDING_HOURS.includes(hours)) throw new TrendingNowError(400, 'invalid-query', '地区或时间不对')
  let response
  let html
  try {
    response = await fetchImpl(
      `https://trends.google.com/trending?geo=${geo}&hours=${hours}&hl=zh-CN`,
      { signal: AbortSignal.timeout(TIMEOUT_MS) },
      proxy(),
    )
    html = await response.text()
  } catch (error) {
    throw new TrendingNowError(502, 'network', error instanceof Error ? error.message : String(error))
  }
  if (response.status === 429) throw new TrendingNowError(429, 'rate-limited', '查得太频繁')
  if (!response.ok) throw new TrendingNowError(502, 'unreadable', `Google 趋势返回 ${response.status}`)
  return { trends: parseTrendingPage(html) }
}
