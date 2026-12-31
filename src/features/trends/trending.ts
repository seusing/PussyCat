// 「Google 趋势」首页的「时下流行」榜:宿主取回公开网页里的榜单(server/trending-now.mjs),这里负责请求、筛选和分类。
import { DEFAULT_BASE_URL } from '../../host/nodeBridgeHost'
import type { GlassOption } from '../../components/GlassMenu'
import { GEO_OPTIONS } from './trendsProtocol'

/** start:开始火起来的时间(UTC 秒);volume:搜索量档位,5 万就是 5 万以上;growth:涨幅(%)。 */
export type TrendingWord = { term: string; start: number; volume: number; growth: number; categories: number[] }
export type LoadTrending = (geo: string, hours: number) => Promise<TrendingWord[]>

/** 全球和中国没有「时下流行」 */
export const hasTrending = (geo: string) => geo !== '' && geo !== 'CN' && GEO_OPTIONS.some((option) => option.value === geo)

export const ALL_CATEGORIES = 0
const OTHER = 11
// 编号和名称是 Google 榜单页自己的(2026-12-24 逐个核对)
const CATEGORIES: ReadonlyMap<number, string> = new Map([
  [17, '体育'], [4, '娱乐'], [10, '法律与政府'], [3, '商业与金融'], [20, '气候'], [14, '政治'], [18, '技术'], [6, '游戏'],
  [16, '购物'], [2, '美容与时尚'], [5, '饮食'], [7, '健康'], [19, '旅行与交通'], [8, '爱好与休闲'], [13, '宠物与动物'],
  [1, '汽车与交通工具'], [15, '科学'], [9, '职业与教育'], [OTHER, '其他'],
])
/** 看板上按分类筛 */
export const CATEGORY_OPTIONS: ReadonlyArray<GlassOption> = [
  { value: String(ALL_CATEGORIES), label: '全部分类' },
  ...[...CATEGORIES].map(([id, label]) => ({ value: String(id), label })),
]
// 各地区最常见的五类各有固定的颜色,换地区、换时间都不变;下标是颜色的序号(TrendsChart 的 keyStyle)
const COLORED = [17, 4, 10, 3, 20]

const FAILURES: Record<string, string> = {
  network: '连不上 Google 趋势，检查网络或代理后重试',
  'rate-limited': 'Google 趋势：查得太频繁，隔一会儿再试',
  unreadable: 'Google 趋势的榜单页可能改版了，需要更新爪爪',
}

const isWord = (value: unknown): value is TrendingWord => {
  const word = value as Partial<TrendingWord> | null
  return typeof word?.term === 'string' && Number.isFinite(word.start) && Number.isFinite(word.volume)
    && Number.isFinite(word.growth) && Array.isArray(word.categories)
}

export async function fetchTrending(base: string | undefined, geo: string, hours: number): Promise<TrendingWord[]> {
  let response: Response
  try {
    response = await fetch(`${(base || DEFAULT_BASE_URL).replace(/\/$/, '')}/trends/trending?geo=${geo}&hours=${hours}`, { cache: 'no-store' })
  } catch (error) {
    if (error instanceof TypeError) throw new Error('无法连接爪爪本地服务，请稍后重试')
    throw error
  }
  const body = (await response.json().catch(() => null)) as { trends?: unknown; reasonCode?: unknown } | null
  if (!response.ok) throw new Error(FAILURES[String(body?.reasonCode)] ?? `取热词失败（${response.status}）`)
  return Array.isArray(body?.trends) ? body.trends.filter(isWord) : []
}

/** 按时间筛,搜索量大的在前;同一档里涨得多的在前,再按开始得晚的在前。 */
export function rankTrending(words: TrendingWord[], { from = 0, to = Infinity } = {}): TrendingWord[] {
  return words
    .filter((word) => word.start >= from && word.start < to)
    .sort((a, b) => b.volume - a.volume || b.growth - a.growth || b.start - a.start)
}

/** ratio:占全部词的几分之几;color:颜色的序号,没有的收在「其余」里。 */
export type CategoryShare = { id: number; label: string; ratio: number; color: number | null }

/**
 * 每个分类占多少。一个词有几个分类时只算第一个,加起来正好是全部。
 * 最多的五类有颜色,按颜色的顺序在前;其余的多的在前。Google 的「其他」不算一类,总在其余里。
 */
export function categoryShares(words: TrendingWord[]): CategoryShare[] {
  const counts = new Map<number, number>()
  for (const { categories: [first] } of words) {
    const id = CATEGORIES.has(first) ? first : OTHER
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  const shares = [...CATEGORIES]
    .map(([id, label]) => ({ id, label, ratio: (counts.get(id) ?? 0) / words.length }))
    .filter(({ ratio }) => ratio > 0)
    .sort((a, b) => b.ratio - a.ratio)
  const top = shares.filter(({ id }) => id !== OTHER).slice(0, COLORED.length)
  // 不在那五类里的,用空出来的颜色
  const guests = top.filter(({ id }) => !COLORED.includes(id))
  const colored = COLORED
    .map((id) => top.find((share) => share.id === id) ?? guests.shift())
    .flatMap((share, color) => (share ? [{ ...share, color }] : []))
  return [...colored, ...shares.filter((share) => !top.includes(share)).map((share) => ({ ...share, color: null }))]
}

const HOUR_MS = 3_600_000
const VOLUME_EDGES = [1_000_000, 100_000, 10_000, 1_000]
const VOLUME_LABELS = ['100万以上', '10万–100万', '1万–10万', '1000–1万', '1000 以下']
// 每种榜按开始火的时间分四段:前三段到几小时为止,剩下的是第四段
const START_BANDS: Record<number, { edges: number[]; labels: string[] }> = {
  4: { edges: [1, 2, 3], labels: ['1 小时内', '1–2 小时前', '2–3 小时前', '3–4 小时前'] },
  24: { edges: [6, 12, 18], labels: ['6 小时内', '6–12 小时前', '12–18 小时前', '18–24 小时前'] },
  48: { edges: [12, 24, 36], labels: ['12 小时内', '12–24 小时前', '24–36 小时前', '36–48 小时前'] },
  168: { edges: [24, 48, 96], labels: ['24 小时内', '1–2 天前', '2–4 天前', '4–7 天前'] },
}

/** 有先后的一段:step 是第几段(从 0 起),ratio 是占全部词的几分之几。 */
export type Band = { step: number; label: string; ratio: number }

function bandsOf(words: TrendingWord[], labels: string[], stepOf: (word: TrendingWord) => number): Band[] {
  const counts = labels.map(() => 0)
  for (const word of words) counts[stepOf(word)] += 1
  return labels.map((label, step) => ({ step, label, ratio: counts[step] / words.length })).filter(({ ratio }) => ratio > 0)
}

/** 第一个符合的是第几段;都不符合的在最后一段。 */
const stepIn = (edges: number[], fits: (edge: number) => boolean) => {
  const step = edges.findIndex(fits)
  return step < 0 ? edges.length : step
}

export const volumeBands = (words: TrendingWord[]) =>
  bandsOf(words, VOLUME_LABELS, ({ volume }) => stepIn(VOLUME_EDGES, (edge) => volume >= edge))

/** hours:榜是过去几小时的 */
export function startBands(words: TrendingWord[], hours: number, now = Date.now()): Band[] {
  const { edges, labels } = START_BANDS[hours]
  return bandsOf(words, labels, ({ start }) => stepIn(edges, (edge) => now - start * 1000 < edge * HOUR_MS))
}

export const trendingUrl = (geo: string, hours: number) => `https://trends.google.com/trending?geo=${geo}&hours=${hours}&hl=zh-CN`
