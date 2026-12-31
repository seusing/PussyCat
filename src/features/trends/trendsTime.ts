// 「Google 趋势」页的时间范围。值有三种:命令认的预设(now 7-d、today 5-y……)、今年 / 去年、
// 自定义的「起始日 结束日」(yyyy-MM-dd yyyy-MM-dd)。
import type { GlassOption } from '../../components/GlassMenu'

export type TrendsTime = string

export const DEFAULT_TIME: TrendsTime = 'today 5-y'
/** Google 趋势的数据从这天开始 */
export const FIRST_DAY = '2004-01-01'
const THIS_YEAR = 'this-year'
const LAST_YEAR = 'last-year'

const LONG_OPTIONS: ReadonlyArray<GlassOption> = [
  { value: 'today 1-m', label: '过去 30 天' },
  { value: 'today 3-m', label: '过去 90 天' },
  { value: 'today 12-m', label: '过去 12 个月' },
  { value: 'today 5-y', label: '过去 5 年' },
  { value: 'all', label: '2004 年至今' },
  { value: THIS_YEAR, label: '今年' },
  { value: LAST_YEAR, label: '去年' },
]
/** 查关键词的时间范围 */
export const TIME_OPTIONS: ReadonlyArray<GlassOption> = [
  { value: 'now 1-H', label: '过去 1 小时' },
  { value: 'now 4-H', label: '过去 4 小时' },
  { value: 'now 1-d', label: '过去 24 小时' },
  { value: 'now 7-d', label: '过去 7 天' },
  ...LONG_OPTIONS,
]
/** 热词榜的时间范围;前四档「时下流行」有现成的榜 */
export const HOT_TIME_OPTIONS: ReadonlyArray<GlassOption> = [
  { value: 'now 4-H', label: '过去 4 小时' },
  { value: 'now 1-d', label: '过去 24 小时' },
  { value: 'now 2-d', label: '过去 48 小时' },
  { value: 'now 7-d', label: '过去 7 天' },
  ...LONG_OPTIONS,
]
const TRENDING_HOURS: Record<string, number> = { 'now 4-H': 4, 'now 1-d': 24, 'now 2-d': 48, 'now 7-d': 168 }

const pad = (value: number) => String(value).padStart(2, '0')

/** 本地日期写成 yyyy-MM-dd */
export const dayOf = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

export function addDays(day: string, days: number): string {
  const [year, month, date] = day.split('-').map(Number)
  return dayOf(new Date(year, month - 1, date + days))
}

export function isDay(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && addDays(value, 0) === value
}

/** 自定义时间段的起止日;预设返回 null。 */
export function dayRange(time: TrendsTime): { start: string; end: string } | null {
  const [start, end, ...rest] = time.split(' ')
  return !rest.length && isDay(start ?? '') && isDay(end ?? '') && start <= end ? { start, end } : null
}

/** 命令行里的时间:今年、去年换成日期,别的原样。 */
export function commandTime(time: TrendsTime, today = dayOf(new Date())): string {
  const year = Number(today.slice(0, 4))
  if (time === THIS_YEAR) return `${year}-01-01 ${today}`
  if (time === LAST_YEAR) return `${year - 1}-01-01 ${year - 1}-12-31`
  return time
}

/** 这段时间是不是到现在为止;去年、早就结束的自定义时间段不是。 */
export function untilNow(time: TrendsTime, today = dayOf(new Date())): boolean {
  const range = dayRange(commandTime(time, today))
  return !range || range.end === today
}

/** 取图表时的时间:一周以内的一段日期换成钟点(UTC),只给日期的话一天只有一个点。 */
export function chartTime(time: TrendsTime, today?: string): string {
  const dates = commandTime(time, today)
  const range = dayRange(dates)
  if (!range || range.end >= addDays(range.start, 7)) return dates
  const hour = (day: string) => new Date(`${day}T00:00:00`).toISOString().slice(0, 13)
  return `${hour(range.start)} ${hour(addDays(range.end, 1))}`
}

export const isTime = (time: unknown): time is TrendsTime =>
  typeof time === 'string' && (dayRange(time) !== null || TIME_OPTIONS.some((option) => option.value === time))

/** 命令回来的一行里的时间 */
export const isCommandTime = (time: unknown): time is string => isTime(time) && time !== THIS_YEAR && time !== LAST_YEAR

export function timeLabel(time: TrendsTime): string {
  const preset = [...TIME_OPTIONS, ...HOT_TIME_OPTIONS].find((option) => option.value === time)
  if (preset) return preset.label
  const range = dayRange(time)
  if (!range) return time
  const [year, month, day] = range.start.split('-').map(Number)
  const [endYear, endMonth, endDay] = range.end.split('-').map(Number)
  if (range.start === `${endYear}-01-01` && range.end === `${endYear}-12-31`) return `${endYear} 年`
  const start = `${year}年${month}月${day}日`
  if (range.start === range.end) return start
  return `${start}–${endYear === year ? '' : `${endYear}年`}${endMonth}月${endDay}日`
}

/**
 * 这个地区、这段时间的热词从哪来:
 * - trending:「时下流行」,突然火起来的词。只有最近 7 天;给了 from / to(秒)就再按开始时间筛。
 * - explore:搜得最多和涨得最快的词。最近 6 天以内的一段它不给(2026-12-24 实测)。
 * - none:两边都没有。
 */
export type HotSource =
  | { kind: 'trending'; hours: number; from?: number; to?: number }
  | { kind: 'explore' }
  | { kind: 'none' }

export function hotSource(time: TrendsTime, hasTrending: boolean, today = dayOf(new Date())): HotSource {
  const hours = TRENDING_HOURS[time]
  if (hours && hasTrending) return { kind: 'trending', hours }
  if (hours) return hours === 168 ? { kind: 'explore' } : { kind: 'none' }
  const range = dayRange(time)
  if (!range || range.start < addDays(today, -6)) return { kind: 'explore' }
  if (!hasTrending) return { kind: 'none' }
  const seconds = (day: string) => new Date(`${day}T00:00:00`).getTime() / 1000
  return { kind: 'trending', hours: 168, from: seconds(range.start), to: seconds(addDays(range.end, 1)) }
}
