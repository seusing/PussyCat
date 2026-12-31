import { formatPercent, formatRise, granularityOf, pointLabel, type Granularity } from './trendsFormat'
import type { TrendsPoint, TrendsResult } from './trendsProtocol'
import { untilNow, type TrendsTime } from './trendsTime'

/** 结论里的一行 */
export type TrendsInsight = { id: string; text: string }

export type Span = { days?: number; months?: number; label: string }

// 走势:最近一段的平均值和紧挨着的前一段比,按整条走势有多少天取
const TREND_SPANS: ReadonlyArray<{ within: number; span: Span }> = [
  { within: 1 / 8, span: { days: 1 / 96, label: '15 分钟' } },
  { within: 1 / 2, span: { days: 1 / 24, label: '1 小时' } },
  { within: 3, span: { days: 1 / 4, label: '6 小时' } },
  { within: 14, span: { days: 1, label: '24 小时' } },
  { within: 60, span: { days: 7, label: '7 天' } },
  { within: 200, span: { days: 30, label: '30 天' } },
  { within: 700, span: { months: 3, label: '3 个月' } },
  { within: Infinity, span: { months: 12, label: '12 个月' } },
]

/** 这条走势拿多长的一段比。一天一个点的至少拿 7 天比:只比一两个点,高低多半是星期几不同。 */
export function spanOf(points: TrendsPoint[]): Span {
  const days = (points[points.length - 1].end - points[0].time) / 86_400
  const length = granularityOf(points) === 'time' ? days : Math.max(days, 15)
  return TREND_SPANS.find((item) => length <= item.within)!.span
}

/** 这段时间早就结束了时,说「最后」而不是「最近」。 */
export const latestWord = (time: TrendsTime) => (untilNow(time) ? '最近' : '最后')

const RISING = 0.2
// 热度是 0–100 的整数,不到 1 的不知道具体多少:两段都不到 QUIET 时看不出涨跌,从不到 1 涨到 NEW 以上算新出现
const QUIET = 2
const NEW = 5
const SEASON_RATIO = 1.3
const SEASON_YEARS = 3
const SPIKE_RATIO = 3
const SPIKE_FOLLOW = 8
const SAME_RATIO = 1.1

/** recent:最近一段的平均热度;change:比前一段涨跌多少;new 是前一段的热度几乎为零,quiet 是两段都几乎为零。 */
export type Trend =
  | { kind: 'up' | 'down' | 'flat'; recent: number; change: number }
  | { kind: 'new' | 'quiet'; recent: number }

const mean = (values: number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0)

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

function shiftBack(seconds: number, span: Span, times: number): number {
  if (span.days) return seconds - span.days * times * 86_400
  const date = new Date(seconds * 1000)
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - (span.months ?? 0) * times, date.getUTCDate()) / 1000
}

/** 第 index 个词最近一段和紧挨着的前一段比。数据不够长就不比(null)。 */
export function trendOf(points: TrendsPoint[], index: number, span: Span): Trend | null {
  const end = points[points.length - 1].end
  const recentStart = shiftBack(end, span, 1)
  const previousStart = shiftBack(end, span, 2)
  const recent = points.filter((point) => point.time >= recentStart).map((point) => point.values[index])
  const previous = points.filter((point) => point.time >= previousStart && point.time < recentStart).map((point) => point.values[index])
  // 前一段要有足够的点,数据不够长就不比
  if (!recent.length || previous.length < recent.length / 2) return null
  const now = mean(recent)
  const before = mean(previous)
  if (Math.max(now, before) < QUIET) return { kind: 'quiet', recent: now }
  if (before < 1 && now >= NEW) return { kind: 'new', recent: now }
  const base = Math.max(before, 1)
  const change = (now - base) / base
  return { kind: change >= RISING ? 'up' : change <= -RISING ? 'down' : 'flat', recent: now, change }
}

const hasData = (points: TrendsPoint[], index: number) => points.some((point) => point.values[index] > 0 || point.low?.[index])

/** 卡片上的几个数:最近一段和前一段比、最高点、平时的热度。span 不给就按曲线有多长取。没有数据返回 null。 */
export function curveStats(points: TrendsPoint[], index = 0, span?: Span) {
  if (!hasData(points, index)) return null
  const compared = span ?? spanOf(points)
  return {
    span: compared,
    trend: trendOf(points, index, compared),
    peak: points.reduce((best, point) => (point.values[index] >= best.values[index] ? point : best)),
    granularity: granularityOf(points),
    usual: Math.round(median(points.map((point) => point.values[index]))),
  }
}
export type CurveStats = NonNullable<ReturnType<typeof curveStats>>

function trendText(word: string, trend: Trend, span: Span, latest: string): string {
  const compare = `${latest} ${span.label}比前 ${span.label}`
  switch (trend.kind) {
    case 'up': return `「${word}」在涨：${compare} ${formatPercent(trend.change)}`
    case 'down': return `「${word}」在跌：${compare} ${formatPercent(trend.change)}`
    case 'flat': return `「${word}」平稳：${compare} ${formatPercent(trend.change)}`
    case 'new': return `「${word}」是新出现的：前 ${span.label}的热度几乎为零`
    case 'quiet': return `「${word}」${latest} ${span.label}的热度几乎为零`
  }
}

const monthOf = (point: TrendsPoint) => new Date(point.time * 1000).getUTCMonth()
const nearMonth = (a: number, b: number) => Math.min((a - b + 12) % 12, (b - a + 12) % 12) <= 1

/** 按周的走势合成按月的:一周算在它开始的那个月。 */
function byMonth(points: TrendsPoint[]): TrendsPoint[] {
  const months = new Map<number, TrendsPoint[]>()
  for (const point of points) {
    const date = new Date(point.time * 1000)
    const start = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / 1000
    months.set(start, [...(months.get(start) ?? []), point])
  }
  return [...months].map(([time, weeks]) => ({
    time,
    end: weeks[weeks.length - 1].end,
    values: weeks[0].values.map((_, index) => mean(weeks.map((week) => week.values[index]))),
  }))
}

/** 每年最热的月份(0–11);至少 3 个整年、最热的月平均到总平均的 1.3 倍、且至少 3 年的最高点落在它前后 1 个月内。 */
function seasonOf(points: TrendsPoint[], index: number): number | null {
  const years = new Map<number, TrendsPoint[]>()
  for (const point of points) {
    const year = new Date(point.time * 1000).getUTCFullYear()
    years.set(year, [...(years.get(year) ?? []), point])
  }
  const fullYears = [...years.values()].filter((list) => list.length === 12)
  if (fullYears.length < SEASON_YEARS) return null
  const sums = Array<number>(12).fill(0)
  const counts = Array<number>(12).fill(0)
  for (const point of points) {
    sums[monthOf(point)] += point.values[index]
    counts[monthOf(point)] += 1
  }
  const averages = sums.map((sum, month) => (counts[month] ? sum / counts[month] : 0))
  const overall = mean(points.map((point) => point.values[index]))
  const hottest = averages.indexOf(Math.max(...averages))
  if (overall <= 0 || averages[hottest] < SEASON_RATIO * overall) return null
  const matching = fullYears.filter((list) => {
    const peak = Math.max(...list.map((point) => point.values[index]))
    return list.some((point) => point.values[index] === peak && nearMonth(monthOf(point), hottest))
  })
  return matching.length >= SEASON_YEARS ? hottest : null
}

/** 最高点是中位数的 3 倍以上才算冲高:在最后 8 个点里是「最近」,之后 8 个点的平均不到它一半是「很快回落」。 */
function spikeOf(points: TrendsPoint[], index: number): { at: number; recent: boolean } | null {
  const values = points.map((point) => point.values[index])
  const peak = Math.max(...values)
  const at = values.lastIndexOf(peak)
  if (peak < SPIKE_RATIO * Math.max(median(values), 1)) return null
  if (at >= values.length - SPIKE_FOLLOW) return { at, recent: true }
  return mean(values.slice(at + 1, at + 1 + SPIKE_FOLLOW)) < peak / 2 ? { at, recent: false } : null
}

function wordInsights(word: string, index: number, points: TrendsPoint[], result: TrendsResult, granularity: Granularity, single: boolean): TrendsInsight[] {
  const id = (name: string) => `${name}-${index}`
  if (!hasData(points, index)) return [{ id: id('none'), text: `「${word}」搜的人太少，Google 没有数据` }]
  // 比较多个词时,每个词的走势在图下面它自己的卡片上
  if (!single) return points.every((point) => point.values[index] < QUIET) ? [{ id: id('low'), text: `「${word}」和别的词比，热度几乎为零` }] : []
  const lines: TrendsInsight[] = []
  const span = spanOf(points)
  const latest = latestWord(result.time)
  const trend = trendOf(points, index, span)
  if (trend) lines.push({ id: id('trend'), text: trendText(word, trend, span, latest) })

  let saidWhen = false
  const season = granularity === 'month' ? seasonOf(points, index) : granularity === 'week' ? seasonOf(byMonth(points), index) : null
  if (season !== null) {
    lines.push({ id: id('season'), text: `「${word}」每年 ${season + 1} 月前后最热` })
    saidWhen = true
  }
  const spike = spikeOf(points, index)
  if (spike) {
    const when = pointLabel(points[spike.at], granularity)
    lines.push({
      id: id('spike'),
      text: spike.recent
        ? `「${word}」${latest}突然冲高（${when}）`
        : `「${word}」${when}${granularity === 'time' ? ' ' : ''}突然冲高，很快回落`,
    })
    saidWhen = true
  }
  if (!saidWhen) {
    const values = points.map((point) => point.values[index])
    const at = values.lastIndexOf(Math.max(...values))
    lines.push({ id: id('peak'), text: `「${word}」最高在 ${pointLabel(points[at], granularity)}` })
  }
  return lines
}

const formatRatio = (ratio: number) => (ratio >= 10 ? String(Math.round(ratio)) : String(Number(ratio.toFixed(1))))

function comparisonInsights(result: TrendsResult, points: TrendsPoint[]): TrendsInsight[] {
  const span = spanOf(points)
  const words = result.keywords.map((word, index) => ({
    word, index,
    average: mean(points.map((point) => point.values[index])),
    trend: trendOf(points, index, span),
  }))
  const lines: TrendsInsight[] = []
  // 平均不到 1 的算不准倍数
  const ranked = words.filter((item) => item.average >= 1).sort((a, b) => b.average - a.average)
  const pairs = ranked.slice(1).map((item, position) => {
    const ahead = ranked[position]
    const ratio = ahead.average / item.average
    return ratio < SAME_RATIO
      ? `「${ahead.word}」和「${item.word}」差不多`
      : `「${ahead.word}」大约是「${item.word}」的 ${formatRatio(ratio)} 倍`
  })
  if (pairs.length) lines.push({ id: 'ratio', text: `搜索量：${pairs.join('，')}` })

  const fresh = words.flatMap((item) => (item.trend?.kind === 'new' ? [{ ...item, recent: item.trend.recent }] : []))
    .sort((a, b) => b.recent - a.recent)[0]
  const rising = words.flatMap((item) => (item.trend?.kind === 'up' ? [{ ...item, change: item.trend.change }] : []))
    .sort((a, b) => b.change - a.change)[0]
  if (fresh) lines.push({ id: 'fastest', text: `涨得最快的是「${fresh.word}」（新出现）` })
  else if (rising) lines.push({ id: 'fastest', text: `涨得最快的是「${rising.word}」（${formatPercent(rising.change)}）` })
  return lines
}

/** 按规则算出的结论。一个词:走势、什么时候最热、搜得最多的地区、上升最快的相关搜索;多个词:搜索量差多少、谁涨得最快。 */
export function trendsInsights(result: TrendsResult): TrendsInsight[] {
  const points = result.timeline
  if (points.length === 0) return []
  const granularity = granularityOf(points)
  const single = result.keywords.length === 1
  const lines: TrendsInsight[] = single ? [] : comparisonInsights(result, points)
  result.keywords.forEach((word, index) => lines.push(...wordInsights(word, index, points, result, granularity, single)))

  if (!single) return lines
  const top = [...result.regions].filter((region) => region.values[0] > 0)
    .sort((a, b) => b.values[0] - a.values[0]).slice(0, 3)
  if (top.length) lines.push({ id: 'regions', text: `搜得最多的地区：${top.map((region) => region.name).join('、')}` })
  const rising = result.related.flatMap((group) => group.rising).slice(0, 3)
  if (rising.length) lines.push({ id: 'related', text: `上升最快的相关搜索：${rising.map((item) => `${item.query}（${formatRise(item.change)}）`).join('、')}` })
  return lines
}
