import { formatPercent, formatRise, granularityOf, pointLabel, type Granularity } from './trendsFormat'
import type { TrendsPoint, TrendsResult } from './trendsProtocol'
import { dayOf, dayRange } from './trendsTime'

/** 结论里的一行;keyword 是这一行说的是第几个词(比较多个词时在行首标上它的颜色)。 */
export type TrendsInsight = { id: string; text: string; keyword?: number }

type Span = { days?: number; months?: number; label: string }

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

/** 一天一个点的走势至少拿 7 天比:只比一两个点,高低多半是星期几不同。 */
function spanOf(points: TrendsPoint[]): Span {
  const days = (points[points.length - 1].end - points[0].time) / 86_400
  const length = granularityOf(points) === 'time' ? days : Math.max(days, 15)
  return TREND_SPANS.find((item) => length <= item.within)!.span
}

/** 自定义的一段早就结束了时,说「最后」而不是「最近」。 */
function latestWord(result: TrendsResult): string {
  const range = dayRange(result.time)
  return !range || range.end === dayOf(new Date()) ? '最近' : '最后'
}

const RISING = 0.2
// 平均热度低于 1 算几乎没人搜(热度是 0–100 的整数)
const QUIET = 1
const SEASON_RATIO = 1.3
const SEASON_YEARS = 3
const SPIKE_RATIO = 3
const SPIKE_FOLLOW = 8
const SAME_RATIO = 1.1

type Trend =
  | { kind: 'up' | 'down' | 'flat'; change: number }
  | { kind: 'new'; recent: number }
  | { kind: 'quiet' }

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

function trendOf(points: TrendsPoint[], index: number, span: Span): Trend | null {
  const end = points[points.length - 1].end
  const recentStart = shiftBack(end, span, 1)
  const previousStart = shiftBack(end, span, 2)
  const recent = points.filter((point) => point.time >= recentStart).map((point) => point.values[index])
  const previous = points.filter((point) => point.time >= previousStart && point.time < recentStart).map((point) => point.values[index])
  // 前一段要有足够的点,数据不够长就不比
  if (!recent.length || previous.length < recent.length / 2) return null
  const now = mean(recent)
  const before = mean(previous)
  if (now < QUIET && before < QUIET) return { kind: 'quiet' }
  if (before < QUIET) return { kind: 'new', recent: now }
  const change = (now - before) / before
  return { kind: change >= RISING ? 'up' : change <= -RISING ? 'down' : 'flat', change }
}

function trendText(word: string, trend: Trend, span: Span, latest: string): string {
  const compare = `${latest} ${span.label}比前 ${span.label}`
  switch (trend.kind) {
    case 'up': return `「${word}」在涨：${compare} ${formatPercent(trend.change)}`
    case 'down': return `「${word}」在跌：${compare} ${formatPercent(trend.change)}`
    case 'flat': return `「${word}」平稳：${compare} ${formatPercent(trend.change)}`
    case 'new': return `「${word}」是新出现的：前 ${span.label}几乎没人搜`
    case 'quiet': return `「${word}」${latest} ${span.label}几乎没人搜`
  }
}

const monthOf = (point: TrendsPoint) => new Date(point.time * 1000).getUTCMonth()
const nearMonth = (a: number, b: number) => Math.min((a - b + 12) % 12, (b - a + 12) % 12) <= 1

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
  if (points.every((point) => point.values[index] === 0)) {
    return [{ id: id('none'), keyword: index, text: `「${word}」搜的人太少，Google 没有数据` }]
  }
  const lines: TrendsInsight[] = []
  const span = spanOf(points)
  const latest = latestWord(result)
  const trend = trendOf(points, index, span)
  if (trend) lines.push({ id: id('trend'), keyword: index, text: trendText(word, trend, span, latest) })
  if (!single) return lines

  let saidWhen = false
  const season = granularity === 'month' ? seasonOf(points, index) : null
  if (season !== null) {
    lines.push({ id: id('season'), keyword: index, text: `「${word}」每年 ${season + 1} 月前后最热` })
    saidWhen = true
  }
  const spike = spikeOf(points, index)
  if (spike) {
    const when = pointLabel(points[spike.at], granularity)
    lines.push({
      id: id('spike'), keyword: index,
      text: spike.recent ? `「${word}」${latest}突然冲高（${when}）` : `「${word}」${when}突然冲高，很快回落`,
    })
    saidWhen = true
  }
  if (!saidWhen) {
    const values = points.map((point) => point.values[index])
    const at = values.lastIndexOf(Math.max(...values))
    lines.push({ id: id('peak'), keyword: index, text: `「${word}」最高在 ${pointLabel(points[at], granularity)}` })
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
  const ranked = words.filter((item) => item.average > 0).sort((a, b) => b.average - a.average)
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

/** 按规则算出的结论,从上到下:比较、各词的走势和时间、地区、上升最快的相关搜索。最后一个没统计完的点不参与。 */
export function trendsInsights(result: TrendsResult): TrendsInsight[] {
  const points = result.timeline.filter((point) => !point.partial)
  if (points.length === 0) return []
  const granularity = granularityOf(points)
  const single = result.keywords.length === 1
  const lines: TrendsInsight[] = single ? [] : comparisonInsights(result, points)
  result.keywords.forEach((word, index) => lines.push(...wordInsights(word, index, points, result, granularity, single)))

  if (single) {
    const top = [...result.regions].filter((region) => region.values[0] > 0)
      .sort((a, b) => b.values[0] - a.values[0]).slice(0, 3)
    if (top.length) lines.push({ id: 'regions', text: `搜得最多的地区：${top.map((region) => region.name).join('、')}` })
  }
  for (const group of result.related) {
    const index = result.keywords.indexOf(group.keyword)
    const rising = group.rising.slice(0, 3)
    if (index < 0 || !rising.length) continue
    lines.push({
      id: `related-${index}`, keyword: index,
      text: `「${group.keyword}」上升最快的相关搜索：${rising.map((item) => `${item.query}（${formatRise(item.change)}）`).join('、')}`,
    })
  }
  return lines
}
