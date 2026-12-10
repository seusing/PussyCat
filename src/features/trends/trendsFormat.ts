import { BREAKOUT, type TrendsPoint } from './trendsProtocol'

/** 走势一个点代表多长:过去 30 / 90 天按天,过去 12 个月按周,过去 5 年和 2004 年至今按月。 */
export type Granularity = 'day' | 'week' | 'month'

const DAY_SECONDS = 86_400

export function granularityOf(points: TrendsPoint[]): Granularity {
  const span = points.length ? points[0].end - points[0].time : DAY_SECONDS
  if (span >= 27 * DAY_SECONDS) return 'month'
  if (span >= 6 * DAY_SECONDS) return 'week'
  return 'day'
}

const parts = (seconds: number) => {
  const date = new Date(seconds * 1000)
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() }
}

/** 结论里说的时间:2026年11月 / 2026年11月29日那周 / 2026年11月29日。 */
export function pointLabel(point: TrendsPoint, granularity: Granularity): string {
  const { year, month, day } = parts(point.time)
  if (granularity === 'month') return `${year}年${month}月`
  return `${year}年${month}月${day}日${granularity === 'week' ? '那周' : ''}`
}

/** 悬停和表格里的时间:按周的点写出起止日期。 */
export function pointRangeLabel(point: TrendsPoint, granularity: Granularity): string {
  if (granularity !== 'week') return pointLabel(point, granularity)
  const start = parts(point.time)
  const last = parts(point.end - DAY_SECONDS)
  const head = `${start.year}年${start.month}月${start.day}日`
  if (last.year !== start.year) return `${head}–${last.year}年${last.month}月${last.day}日`
  return `${head}–${last.month}月${last.day}日`
}

/** 变化比例写成 +35% / −28% / 0%。 */
export function formatPercent(ratio: number): string {
  const percent = Math.round(ratio * 100)
  if (percent > 0) return `+${percent}%`
  if (percent < 0) return `−${-percent}%`
  return '0%'
}

/** 相关搜索「上升」一栏的涨幅:达到 BREAKOUT 写「暴增」。 */
export function formatRise(change: number): string {
  return change >= BREAKOUT ? '暴增' : `+${Math.round(change).toLocaleString('zh-CN')}%`
}
