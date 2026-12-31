// 「Google 趋势」页的数据形状,以及它和爪爪原生命令 google-trends/explore(opencli-overrides/google-trends/explore.js)之间的约定。
import { DEFAULT_TIME, commandTime, isCommandTime, isTime, timeLabel, type TrendsTime } from './trendsTime'

export const TRENDS_COMMAND = 'google-trends/explore'
const RUN_PREFIX = 'trends:'
export const MAX_KEYWORDS = 5
/** 命令在 stderr 上报的进度:Chrome 里的查询窗口被挡住、又露出来了 */
export const TRENDS_PROGRESS = { hidden: 'google-trends: window-hidden', visible: 'google-trends: window-visible' } as const

export const isTrendsRunId = (runId: string) => runId.startsWith(RUN_PREFIX)
export const trendsRunId = (nonce: string) => `${RUN_PREFIX}${nonce}`

export type TrendsProperty = 'web' | 'images' | 'news' | 'froogle' | 'youtube'

/** 关键词是空的就是查热词 */
export type TrendsQuery = { keywords: string[]; geo: string; time: TrendsTime; property: TrendsProperty }

/** 按关键词顺序;low 标出哪些词的 0 其实是 Google 写的「<1」:有人搜,只是太少。 */
export type TrendsValues = { values: number[]; low?: boolean[] }
/** 走势上的一个点:time / end 是这一段的起止(UTC 秒),values 是热度(0–100),partial 是还没统计完的最后一段。 */
export type TrendsPoint = TrendsValues & { time: number; end: number; partial?: boolean }
/** 只查一个词时 values 是热度(0–100);比较多个词时是各词在这个地区所占的比例(%)。 */
export type TrendsRegion = TrendsValues & { code: string; name: string }
/** 热门:value 是热度;上升:change 是涨幅(%),达到 BREAKOUT 是「暴增」。 */
export type TrendsRelatedItem = { query: string; value: number; change: number }
export type TrendsRelated = { keyword: string; top: TrendsRelatedItem[]; rising: TrendsRelatedItem[] }

export type TrendsResult = TrendsQuery & {
  timeline: TrendsPoint[]
  regions: TrendsRegion[]
  related: TrendsRelated[]
}

export const BREAKOUT = 5000

export const DEFAULT_PROPERTY: TrendsProperty = 'web'

export const PROPERTY_OPTIONS: ReadonlyArray<{ value: TrendsProperty; label: string }> = [
  { value: 'web', label: '网页搜索' },
  { value: 'images', label: '图片搜索' },
  { value: 'news', label: '新闻搜索' },
  { value: 'froogle', label: 'Google 购物' },
  { value: 'youtube', label: 'YouTube 搜索' },
]

export const GEO_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '', label: '全球' },
  { value: 'US', label: '美国' },
  { value: 'CN', label: '中国' },
  { value: 'TW', label: '台湾' },
  { value: 'HK', label: '香港' },
  { value: 'JP', label: '日本' },
  { value: 'KR', label: '韩国' },
  { value: 'SG', label: '新加坡' },
  { value: 'MY', label: '马来西亚' },
  { value: 'TH', label: '泰国' },
  { value: 'VN', label: '越南' },
  { value: 'ID', label: '印度尼西亚' },
  { value: 'PH', label: '菲律宾' },
  { value: 'IN', label: '印度' },
  { value: 'AU', label: '澳大利亚' },
  { value: 'CA', label: '加拿大' },
  { value: 'GB', label: '英国' },
  { value: 'DE', label: '德国' },
  { value: 'FR', label: '法国' },
  { value: 'IT', label: '意大利' },
  { value: 'ES', label: '西班牙' },
  { value: 'BR', label: '巴西' },
  { value: 'MX', label: '墨西哥' },
]

const labelOf = <T extends string>(options: ReadonlyArray<{ value: T; label: string }>, value: T) =>
  options.find((option) => option.value === value)?.label ?? value

export const propertyLabel = (property: TrendsProperty) => labelOf(PROPERTY_OPTIONS, property)
export const geoLabel = (geo: string) => labelOf(GEO_OPTIONS, geo)

/** 「最近」标签上的字:关键词,再加上和现在选着的(current)不一样的地区、时间和类型。 */
export function queryLabel(query: TrendsQuery, current: Pick<TrendsQuery, 'geo' | 'time'>): string {
  return [
    query.keywords.join('、'),
    query.geo !== current.geo ? geoLabel(query.geo) : '',
    query.time !== current.time ? timeLabel(query.time) : '',
    query.property !== DEFAULT_PROPERTY ? propertyLabel(query.property) : '',
  ].filter(Boolean).join(' · ')
}

/** 按中英文逗号和顿号切开,去掉空的和重复的;不截断,超过 MAX_KEYWORDS 由调用方提示。 */
export function parseKeywords(text: string): string[] {
  const words = text.split(/[,，、]/).map((word) => word.trim().replace(/\s+/g, ' ')).filter(Boolean)
  return [...new Set(words)]
}

/** 存过的一次查询;不是就返回 null。 */
export function parseQuery(value: unknown): TrendsQuery | null {
  if (!isRecord(value)) return null
  const { keywords, geo, time } = value
  const property = PROPERTY_OPTIONS.find((option) => option.value === value.property)?.value
  if (!isKeywords(keywords) || typeof geo !== 'string' || !isTime(time) || !property) return null
  return { keywords, geo, time, property }
}

export function sameQuery(a: TrendsQuery, b: TrendsQuery): boolean {
  return a.geo === b.geo && a.time === b.time && a.property === b.property
    && a.keywords.length === b.keywords.length && a.keywords.every((word, index) => word === b.keywords[index])
}

/** 命令行参数;是默认值的参数不传。 */
export function trendsArgv(query: TrendsQuery): string[] {
  return [
    'google-trends', 'explore', ...(query.keywords.length ? [query.keywords.join(',')] : []),
    ...(query.geo ? ['--geo', query.geo] : []),
    ...(query.time !== DEFAULT_TIME ? ['--time', commandTime(query.time)] : []),
    ...(query.property !== DEFAULT_PROPERTY ? ['--property', query.property] : []),
    '-f', 'json',
  ]
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isKeywords = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length >= 1 && value.length <= MAX_KEYWORDS && value.every((word) => typeof word === 'string' && word.length > 0)
const numbers = (value: unknown, length: number): number[] | null =>
  (Array.isArray(value) && value.length === length && value.every(isNumber) ? value : null)

function point(value: unknown, length: number): TrendsPoint | null {
  if (!isRecord(value) || !isNumber(value.time) || !isNumber(value.end)) return null
  const values = numbers(value.values, length)
  if (!values) return null
  return { time: value.time, end: value.end, values, ...(value.partial === true ? { partial: true } : {}) }
}

function region(value: unknown, length: number): TrendsRegion | null {
  if (!isRecord(value) || typeof value.code !== 'string' || typeof value.name !== 'string') return null
  const values = numbers(value.values, length)
  return values ? { code: value.code, name: value.name, values } : null
}

function relatedItems(value: unknown): TrendsRelatedItem[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => (isRecord(item) && typeof item.query === 'string' && item.query && isNumber(item.value) && isNumber(item.change)
    ? [{ query: item.query, value: item.value, change: item.change }]
    : []))
}

/**
 * 校验宿主回来的那一行。关键词、时间、类型或走势不对就整个不认(返回 null);
 * 地区和相关搜索里个别坏掉的条目直接跳过。
 */
export function parseTrendsResult(rows: unknown): TrendsResult | null {
  const row = Array.isArray(rows) ? rows[0] : undefined
  if (!isRecord(row)) return null
  const query = parseQuery(row)
  if (!query || !isCommandTime(row.time)) return null
  const { keywords } = query
  if (!Array.isArray(row.timeline) || row.timeline.length === 0) return null
  const timeline = row.timeline.map((item) => point(item, keywords.length))
  if (timeline.some((item) => item === null)) return null
  const regions = Array.isArray(row.regions)
    ? row.regions.map((item) => region(item, keywords.length)).filter((item): item is TrendsRegion => item !== null)
    : []
  const related = Array.isArray(row.related)
    ? row.related.flatMap((item) => (isRecord(item) && typeof item.keyword === 'string'
      ? [{ keyword: item.keyword, top: relatedItems(item.top), rising: relatedItems(item.rising) }]
      : []))
    : []
  return { ...query, timeline: timeline as TrendsPoint[], regions, related }
}

/** 校验查热词回来的那一行;一个词都没有就不认。 */
export function parseHotWords(rows: unknown): TrendsRelated | null {
  const row = Array.isArray(rows) ? rows[0] : undefined
  if (!isRecord(row) || !Array.isArray(row.related)) return null
  const group: unknown = row.related[0]
  if (!isRecord(group)) return null
  const rising = relatedItems(group.rising)
  const top = relatedItems(group.top)
  if (!rising.length && !top.length) return null
  return { keyword: '', rising, top }
}

// 命令自己写的中文说明(查得太频繁、页面没给数据、窗口被挡住、要人机验证……),宿主把它放在 detail 里
const OWN_MESSAGE = /Google (?:趋势|要求人机验证)：[^\n'"]*/

/** 报错显示成一行字:命令自己的说明优先,否则用宿主归类后的 summary。 */
export function trendsErrorText(error?: { summary?: string; detail?: string }): string {
  const own = OWN_MESSAGE.exec(error?.detail ?? '')?.[0] ?? OWN_MESSAGE.exec(error?.summary ?? '')?.[0]
  return own?.trim() || error?.summary || '查询失败'
}
