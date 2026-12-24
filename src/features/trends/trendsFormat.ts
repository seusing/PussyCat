import { BREAKOUT, type TrendsPoint } from './trendsProtocol'

/** 走势一个点代表多长:过去 7 天以内按几分钟到一小时,过去 30 / 90 天按天,过去 12 个月按周,过去 5 年和 2004 年至今按月。 */
export type Granularity = 'time' | 'day' | 'week' | 'month'

const DAY_SECONDS = 86_400
const HOUR_MS = 3_600_000

export function granularityOf(points: TrendsPoint[]): Granularity {
  const span = points.length ? points[0].end - points[0].time : DAY_SECONDS
  if (span >= 27 * DAY_SECONDS) return 'month'
  if (span >= 6 * DAY_SECONDS) return 'week'
  if (span >= DAY_SECONDS) return 'day'
  return 'time'
}

const parts = (seconds: number) => {
  const date = new Date(seconds * 1000)
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() }
}

/** 本地时间:12月24日 17:40 */
export function momentLabel(ms: number): string {
  const date = new Date(ms)
  const clock = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  return `${date.getMonth() + 1}月${date.getDate()}日 ${clock}`
}

/** 结论里说的时间:2026年11月 / 2026年11月29日那周 / 2026年11月29日 / 11月29日 15:00(本地时间)。 */
export function pointLabel(point: TrendsPoint, granularity: Granularity): string {
  if (granularity === 'time') return momentLabel(point.time * 1000)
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

/** 热词的搜索量档位:500+ / 5万+ / 100万+。 */
export function formatVolume(volume: number): string {
  return volume >= 10_000 ? `${volume / 10_000}万+` : `${volume}+`
}

/** 热词从什么时候开始火:一天以内写多久以前,更早写日期。 */
export function formatSince(seconds: number, now = Date.now()): string {
  const ago = now - seconds * 1000
  if (ago < HOUR_MS) return `${Math.max(1, Math.round(ago / 60_000))} 分钟前`
  if (ago < 24 * HOUR_MS) return `${Math.floor(ago / HOUR_MS)} 小时前`
  const date = new Date(seconds * 1000)
  return `${date.getMonth() + 1}月${date.getDate()}日`
}
