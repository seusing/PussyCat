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
// 编号和名称是 Google 榜单页自己的(2026-12-24 逐个核对)
export const CATEGORY_OPTIONS: ReadonlyArray<GlassOption> = ([
  [ALL_CATEGORIES, '全部分类'], [4, '娱乐'], [17, '体育'], [18, '技术'], [3, '商业与金融'], [6, '游戏'], [16, '购物'],
  [2, '美容与时尚'], [5, '饮食'], [7, '健康'], [19, '旅行与交通'], [8, '爱好与休闲'], [13, '宠物与动物'],
  [1, '汽车与交通工具'], [15, '科学'], [20, '气候'], [9, '职业与教育'], [14, '政治'], [10, '法律与政府'], [11, '其他'],
] as const).map(([id, label]) => ({ value: String(id), label }))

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

/** 按时间和分类筛,搜索量大的在前;同一档里涨得多的在前,再按开始得晚的在前。 */
export function rankTrending(words: TrendingWord[], { from = 0, to = Infinity, category = ALL_CATEGORIES } = {}): TrendingWord[] {
  return words
    .filter((word) => word.start >= from && word.start < to && (category === ALL_CATEGORIES || word.categories.includes(category)))
    .sort((a, b) => b.volume - a.volume || b.growth - a.growth || b.start - a.start)
}

export const trendingUrl = (geo: string, hours: number) => `https://trends.google.com/trending?geo=${geo}&hours=${hours}&hl=zh-CN`
