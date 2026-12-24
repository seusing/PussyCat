// 演示模式下 google-trends/explore 的结果:按参数造一份形状和真结果一样的数据(第一个词逐年上涨、每年 7 月最热,
// 最后一段没统计完),好在没有本地服务时也能看到「Google 趋势」页长什么样。不给关键词时是一份热词。
import type { TrendingWord } from '../features/trends/trending'
import { dayRange } from '../features/trends/trendsTime'

const DAY = 86_400
const DEMO_REGIONS: ReadonlyArray<[string, string]> = [
  ['US', '美国'], ['JP', '日本'], ['KR', '韩国'], ['TW', '台湾'], ['SG', '新加坡'], ['MY', '马来西亚'],
  ['HK', '香港'], ['CA', '加拿大'], ['AU', '澳大利亚'], ['GB', '英国'], ['DE', '德国'], ['TH', '泰国'],
]
// 相关搜索:关键词后面接这些字;上升的涨幅 5000 是「暴增」
const DEMO_RISING: ReadonlyArray<[string, number]> = [['装备清单', 5000], ['灯', 450], ['地推荐', 300], ['新手', 180], ['桌椅', 120]]
const DEMO_TOP: ReadonlyArray<[string, number]> = [['装备', 100], ['地', 82], ['帐篷', 64], ['用品', 41], ['攻略', 33]]

// 演示的热词:词、分类编号(同 trending.ts)
const DEMO_HOT: ReadonlyArray<[string, number]> = [
  ['圣诞树', 8], ['滑雪装备', 17], ['跨年烟花', 4], ['寒潮', 20], ['新年手帐', 16], ['热红酒做法', 5], ['露营取暖', 19], ['年度总结', 9],
  ['冬至', 11], ['羽绒服清洗', 16], ['单板滑雪', 17], ['跨年电影', 4], ['围巾系法', 2], ['流感疫苗', 7], ['新年倒数', 4], ['冰雪大世界', 19],
]

/** 演示的「时下流行」榜:从现在往前,每个词隔几小时开始火。 */
export async function demoTrending(_geo: string, hours: number, now = Date.now()): Promise<TrendingWord[]> {
  return DEMO_HOT.map(([term, category], index) => ({
    term,
    start: Math.round(now / 1000 - (hours * 3600 * (index + 0.5)) / DEMO_HOT.length),
    volume: [1_000_000, 200_000, 50_000, 10_000, 2_000][Math.floor(index / 3)] ?? 500,
    growth: 1000 - index * 50,
    categories: [category],
  }))
}

const isFlag = (value: string | undefined) => !!value && value.startsWith('-')

function flag(argv: string[], name: string, fallback: string): string {
  const index = argv.indexOf(name)
  return index >= 0 && argv[index + 1] !== undefined ? argv[index + 1] : fallback
}

/** 每个点的起止(UTC 秒),最后一段截到今天、还没统计完。 */
function periods(time: string, now: Date): Array<[number, number]> {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) / 1000
  const hours = ({ 'now 1-H': 1, 'now 4-H': 4, 'now 1-d': 24, 'now 7-d': 168 } as Record<string, number>)[time]
  if (hours) {
    const step = (hours * 3600) / 168
    const end = Math.floor(now.getTime() / 1000)
    return Array.from({ length: 168 }, (_, index) => [end - (168 - index) * step, end - (167 - index) * step])
  }
  const range = dayRange(time)
  if (range) {
    const start = Date.parse(range.start) / 1000
    const total = (Date.parse(range.end) / 1000 - start) / DAY + 1
    const step = Math.ceil(total / 90)
    return Array.from({ length: Math.ceil(total / step) }, (_, index) => [start + index * step * DAY, start + (index + 1) * step * DAY])
  }
  if (time === 'today 1-m' || time === 'today 3-m') {
    const days = time === 'today 1-m' ? 30 : 90
    return Array.from({ length: days }, (_, index) => {
      const start = today - (days - 1 - index) * DAY
      return [start, start + DAY]
    })
  }
  if (time === 'today 12-m') {
    const sunday = today - now.getUTCDay() * DAY
    return Array.from({ length: 53 }, (_, index) => {
      const start = sunday - (52 - index) * 7 * DAY
      return [start, start + 7 * DAY]
    })
  }
  const firstYear = time === 'all' ? 2004 : now.getUTCFullYear() - 5
  const firstMonth = time === 'all' ? 0 : now.getUTCMonth()
  const list: Array<[number, number]> = []
  for (let year = firstYear, month = firstMonth; Date.UTC(year, month, 1) <= now.getTime(); month += 1) {
    list.push([Date.UTC(year, month, 1) / 1000, Date.UTC(year, month + 1, 1) / 1000])
  }
  return list
}

/** 0–1 之间、按 (词, 点) 固定的小起伏 */
const wobble = (word: number, index: number) => {
  const x = Math.sin(word * 91.7 + index * 12.9898) * 43758.5453
  return x - Math.floor(x)
}

export function demoTrendsRow(argv: string[], now = new Date()) {
  const keywords = isFlag(argv[2]) ? [] : (argv[2] ?? '露营').split(',').filter(Boolean)
  const geo = flag(argv, '--geo', '')
  const time = flag(argv, '--time', 'today 5-y')
  const property = flag(argv, '--property', 'web')
  const params = [
    ...(keywords.length ? [`q=${keywords.map(encodeURIComponent).join(',')}`] : []),
    `date=${encodeURIComponent(time)}`,
    ...(geo ? [`geo=${geo}`] : []),
    ...(property !== 'web' ? [`gprop=${property}`] : []),
    'hl=zh-CN',
  ]
  const url = `https://trends.google.com/explore?${params.join('&')}`
  if (keywords.length === 0) {
    const words = DEMO_HOT.map(([query], index) => ({ query, value: 100 - index * 6, change: Math.max(20, 1200 - index * 90) }))
    return { keywords, geo, time, property, url, timeline: [], regions: [], related: [{ keyword: '', rising: words, top: words }], demo: true }
  }
  const spans = periods(time, now)
  const raw = spans.map(([start], index) => {
    const month = new Date(start * 1000).getUTCMonth()
    const season = 1 + 0.6 * Math.cos(((month - 6) / 12) * 2 * Math.PI)
    const growth = 0.4 + 0.6 * (index / Math.max(1, spans.length - 1)) ** 2
    return keywords.map((_, word) => {
      const level = word === 0 ? growth * season : (0.75 - word * 0.12) * (1 + 0.25 * Math.cos(((month - 1) / 12) * 2 * Math.PI))
      return Math.max(0, level * (0.88 + 0.24 * wobble(word, index)))
    })
  })
  const peak = Math.max(...raw.flat(), 1e-9)
  const timeline = spans.map(([start, end], index) => ({
    time: start,
    end,
    values: raw[index].map((value) => Math.round((value / peak) * 100)),
    ...(index === spans.length - 1 ? { partial: true } : {}),
  }))
  const regions = DEMO_REGIONS.slice(0, 10).map(([code, name], rank) => {
    if (keywords.length === 1) return { code, name, values: [Math.round(100 * 0.82 ** rank)] }
    const weights = keywords.map((_, word) => (word === 0 ? 2.2 : 1) * (0.6 + wobble(word, rank)))
    const total = weights.reduce((sum, weight) => sum + weight, 0)
    const shares = weights.map((weight) => Math.round((weight / total) * 100))
    shares[0] += 100 - shares.reduce((sum, share) => sum + share, 0)
    return { code, name, values: shares }
  })
  const related = keywords.map((keyword) => ({
    keyword,
    rising: DEMO_RISING.map(([suffix, change], rank) => ({ query: `${keyword}${suffix}`, value: 40 - rank * 6, change })),
    top: DEMO_TOP.map(([suffix, value]) => ({ query: `${keyword}${suffix}`, value, change: 0 })),
  }))
  return {
    keywords, geo, time, property, url,
    timeline, regions, related,
    demo: true,
  }
}
