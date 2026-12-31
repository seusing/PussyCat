// 「Google 趋势」的取数:打开 Google 官方的嵌入图表页,解析页面自己取回来的那份数据。
// 页面由桌面壳在不显示的窗口里打开(src-tauri/src/trends_chart.rs),这里管地址、解析和重试。
import { chartTime, commandTime } from './trendsTime'
import type { TrendsPoint, TrendsQuery, TrendsRegion, TrendsRelated, TrendsRelatedItem, TrendsValues } from './trendsProtocol'

/** 打开一张图表,返回它取到的响应;被拒绝时 status 是 429、body 是空的。 */
export type LoadChart = (url: string) => Promise<{ status: number; body: string }>

/** related 的查询不带关键词时,是这段时间的热词 */
export type ChartData = { timeline: TrendsPoint[]; regions: TrendsRegion[]; related: TrendsRelated }
export type ChartKind = keyof ChartData
export type ChartSource = { [Kind in ChartKind]: (query: TrendsQuery) => Promise<ChartData[Kind]> }

const WIDGETS: Record<ChartKind, string> = { timeline: 'TIMESERIES', regions: 'GEO_MAP', related: 'RELATED_QUERIES' }
const REFUSED = 429
/** 偶尔会被拒绝一次,隔两秒再开就给 */
const REFUSED_ATTEMPTS = 3
const RETRY_AFTER_MS = 2000
const UNREACHED_ATTEMPTS = 2
const DAY = 86_400

const BUSY = 'Google 趋势：查得太频繁，隔一会儿再试'
const UNREACHED = '打不开 Google 趋势，检查网络或代理后重试'
const UNREADABLE = 'Google 趋势：返回的数据看不懂，需要更新爪爪'

export function chartUrl(kind: ChartKind, { keywords, geo, time, property }: TrendsQuery): string {
  const range = chartTime(time)
  const gprop = property === 'web' ? '' : property
  const items = keywords.length ? keywords.map((keyword) => ({ keyword, geo, time: range })) : [{ geo, time: range }]
  const summary = [`date=${range}`, `geo=${geo}`, ...(gprop ? [`gprop=${gprop}`] : []), ...(keywords.length ? [`q=${keywords.join(',')}`] : [])].join('&')
  const params = [
    `req=${encodeURIComponent(JSON.stringify({ comparisonItem: items, category: 0, property: gprop }))}`,
    `tz=${new Date().getTimezoneOffset()}`,
    `eq=${encodeURIComponent(summary)}`,
    'hl=zh-CN',
  ]
  return `https://trends.google.com/trends/embed/explore/${WIDGETS[kind]}?${params.join('&')}`
}

/** 同样的条件在 Google 趋势网站上的地址 */
export function exploreUrl({ keywords, geo, time, property }: TrendsQuery): string {
  const params = [
    ...(keywords.length ? [`q=${keywords.map(encodeURIComponent).join(',')}`] : []),
    `date=${encodeURIComponent(commandTime(time))}`,
    ...(geo ? [`geo=${geo}`] : []),
    ...(property !== 'web' ? [`gprop=${property}`] : []),
    'hl=zh-CN',
  ]
  return `https://trends.google.com/explore?${params.join('&')}`
}

type RawPoint = { time: string; value: number[]; hasData: boolean[]; isPartial?: boolean }
type RawRegion = { geoCode?: string; geoName: string; value: number[]; hasData: boolean[] }
type RawWords = { rankedKeyword: Array<{ query: string; value: number }> }

/** 不到 1 的和没有数据的 value 都是 0,靠 hasData 分开。 */
function toValues(value: number[], hasData: boolean[]): TrendsValues {
  const low = value.map((amount, index) => amount === 0 && hasData[index])
  return { values: value, ...(low.includes(true) ? { low } : {}) }
}

/** 最后一个点没有写到什么时候为止:按前一段的长度推,按月的推到下个月 1 日。 */
function lastEnd(time: number, step: number): number {
  if (step < 28 * DAY) return time + step
  const date = new Date(time * 1000)
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) / 1000
}

function toPoints(rows: RawPoint[]): TrendsPoint[] {
  const times = rows.map((row) => Number(row.time))
  const points = rows.map(({ value, hasData, isPartial }, index): TrendsPoint => ({
    time: times[index],
    end: times[index + 1] ?? lastEnd(times[index], index > 0 ? times[index] - times[index - 1] : DAY),
    ...toValues(value, hasData),
    ...(isPartial ? { partial: true } : {}),
  }))
  // 一小时刚开始的几分钟还没有数据,Google 先给 0
  const last = rows.at(-1)
  return last?.isPartial && !last.hasData.includes(true) ? points.slice(0, -1) : points
}

const PARSERS: { [Kind in ChartKind]: (data: Record<string, unknown>, query: TrendsQuery) => ChartData[Kind] } = {
  timeline: (data) => toPoints(data.timelineData as RawPoint[]),
  regions: (data) => (data.geoMapData as RawRegion[])
    .filter(({ hasData }) => hasData.some(Boolean))
    .map(({ geoCode, geoName, value, hasData }) => ({ code: geoCode ?? geoName, name: geoName, ...toValues(value, hasData) })),
  // 第一栏是热门(value 是热度),第二栏是上升(value 是涨幅)
  related: (data, { keywords }) => {
    const [top, rising] = data.rankedList as RawWords[]
    const items = (list: RawWords | undefined, item: (value: number) => Omit<TrendsRelatedItem, 'query'>) =>
      (list?.rankedKeyword ?? []).map(({ query, value }) => ({ query, ...item(value) }))
    return {
      keyword: keywords[0] ?? '',
      top: items(top, (value) => ({ value, change: 0 })),
      rising: items(rising, (change) => ({ value: 0, change })),
    }
  },
}

export function parseChart<Kind extends ChartKind>(kind: Kind, query: TrendsQuery, body: string): ChartData[Kind] {
  try {
    // 正文前面有一行 )]}' ,防止被当成脚本执行
    return PARSERS[kind]((JSON.parse(body.slice(body.indexOf('{'))) as { default: Record<string, unknown> }).default, query)
  } catch (error) {
    throw new Error(UNREADABLE, { cause: error })
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** 用嵌入图表取数;被拒绝或没打开时隔一会儿再试,还不行就报错。 */
export function chartSource(load: LoadChart, wait = sleep): ChartSource {
  async function fetchChart<Kind extends ChartKind>(kind: Kind, query: TrendsQuery): Promise<ChartData[Kind]> {
    const url = chartUrl(kind, query)
    for (let attempt = 1; ; attempt += 1) {
      const reply = await load(url).catch((error: unknown) => {
        if (attempt >= UNREACHED_ATTEMPTS) throw new Error(UNREACHED, { cause: error })
        return null
      })
      if (reply && reply.status !== REFUSED) return parseChart(kind, query, reply.body)
      if (reply && attempt >= REFUSED_ATTEMPTS) throw new Error(BUSY)
      await wait(RETRY_AFTER_MS)
    }
  }
  return {
    timeline: (query) => fetchChart('timeline', query),
    regions: (query) => fetchChart('regions', query),
    related: (query) => fetchChart('related', query),
  }
}
