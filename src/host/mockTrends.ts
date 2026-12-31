// 演示模式下的 Google 趋势:造一份形状和真数据一样的热词和图表,好在没有本地服务时也能看到这一页长什么样。
// 热词从开始火的时候冲上去再慢慢回落;别的词逐年上涨、每年 7 月最热。
import type { ChartSource } from '../features/trends/trendsCharts'
import type { TrendsPoint, TrendsQuery, TrendsRegion, TrendsRelated } from '../features/trends/trendsProtocol'
import type { TrendingWord } from '../features/trends/trending'
import { chartTime, dayRange } from '../features/trends/trendsTime'

const HOUR = 3600
const DAY = 24 * HOUR
/** 每张图表等这么久再给,看得到正在取的样子 */
const DELAY_MS = 350

const COUNTRIES = ['美国', '日本', '韩国', '台湾', '新加坡', '马来西亚', '香港', '加拿大', '澳大利亚', '英国', '德国', '泰国', '法国', '越南']
const STATES = ['夏威夷', '华盛顿州', '加利福尼亚', '纽约', '科罗拉多', '俄勒冈', '内华达', '马萨诸塞', '犹他', '伊利诺伊', '德克萨斯', '佛罗里达', '缅因', '阿拉斯加']
// 相关搜索:关键词后面接这些字。上升的涨幅 5000 是「暴增」
const RISING: ReadonlyArray<[string, number]> = [
  ['在哪里看', 5000], ['多少钱', 1450], ['推荐', 900], ['新手', 650], ['攻略', 450], ['视频', 300], ['是什么', 180], ['时间', 120], ['图片', 80], ['价格', 60],
]
const TOP: ReadonlyArray<[string, number]> = [
  ['推荐', 100], ['攻略', 82], ['视频', 64], ['价格', 51], ['图片', 41], ['是什么', 33], ['多少钱', 27], ['新手', 19], ['时间', 12], ['在哪里看', 8],
]

// 演示的热词和它的分类编号(同 trending.ts),搜得多的在前
const HOT: ReadonlyArray<[string, number]> = [
  ['跨年烟花', 4], ['寒潮', 20], ['圣诞树', 8], ['世界杯预选赛', 17],
  ['降准', 3], ['跨年电影', 4], ['单板滑雪', 17], ['流感疫苗', 7], ['新年倒数', 4], ['个税年度汇算', 10], ['折叠屏手机', 18], ['冰雪大世界', 19],
  ['热红酒做法', 5], ['年度总结', 9], ['羽绒服清洗', 16], ['围巾系法', 2], ['露营取暖', 19], ['新年手帐', 16], ['网球公开赛', 17], ['暴雪预警', 20],
  ['演唱会抢票', 4], ['黄金价格', 3], ['冬季马拉松', 17], ['猫咪感冒', 13], ['电动车续航', 1], ['日全食', 15], ['新番导视', 4], ['元旦高速免费', 19],
  ['社保调整', 10], ['存款利率', 3], ['篮球集锦', 17], ['大雾', 20], ['颁奖典礼', 4], ['独立游戏', 6], ['冬至饺子', 5], ['滑雪服', 16],
  ['红毯造型', 2], ['选课系统', 9], ['冰球', 17], ['路面结冰', 20], ['脱口秀', 4], ['劳动合同', 10], ['美元汇率', 3], ['手机清理', 18],
  ['火锅底料', 5], ['花滑', 17], ['热水袋', 7], ['旧手机回收', 18],
]
const VOLUMES: ReadonlyArray<[number, number]> = [[1, 1_000_000], [2, 500_000], [4, 200_000], [8, 100_000], [14, 50_000], [22, 20_000], [30, 10_000], [40, 5_000]]
const GROWTHS = [1000, 1000, 700, 1000, 400, 300, 1000, 200, 150, 500, 100, 75]

/** 0–1 之间、按 (词, 点) 固定的小起伏 */
const wobble = (word: number, index: number) => {
  const x = Math.sin(word * 91.7 + index * 12.9898) * 43758.5453
  return x - Math.floor(x)
}
/** 第 index 个热词是几小时前开始火的:半小时到六天多,越近的越密 */
const hoursAgo = (index: number) => 0.4 * 1.135 ** ((index * 17 + 20) % HOT.length)

/** 演示的「时下流行」榜 */
export async function demoTrending(_geo: string, hours: number, now = Date.now()): Promise<TrendingWord[]> {
  return HOT.flatMap(([term, category], index) => (hoursAgo(index) < hours
    ? [{
      term,
      start: Math.round(now / 1000 - hoursAgo(index) * HOUR),
      volume: VOLUMES.find(([until]) => index < until)?.[1] ?? 2_000,
      growth: GROWTHS[index % GROWTHS.length],
      categories: [category],
    }]
    : []))
}

/** 每个点的起止(UTC 秒),疏密和 Google 给的一样;最后一段还没统计完。 */
function periods(time: string, now: Date): Array<[number, number]> {
  const evenly = (count: number, step: number, end: number) =>
    Array.from({ length: count }, (_, index): [number, number] => [end - (count - index) * step, end - (count - 1 - index) * step])
  const recent = ({ 'now 1-H': [60, 60], 'now 4-H': [240, 60], 'now 1-d': [180, 480], 'now 7-d': [169, HOUR] } as Record<string, [number, number]>)[time]
  if (recent) return evenly(recent[0], recent[1], (Math.floor(now.getTime() / 1000 / recent[1]) + 1) * recent[1])
  const tomorrow = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1) / 1000
  if (/T\d\d$/.test(time)) {
    const [start, end] = time.split(' ').map((hour) => Date.parse(`${hour}:00Z`) / 1000)
    const step = end - start > DAY ? HOUR : 480
    const last = Math.min(end, (Math.floor(now.getTime() / 1000 / step) + 1) * step)
    return evenly(Math.ceil((last - start) / step), step, last)
  }
  const range = dayRange(time)
  if (range) {
    const start = Date.parse(range.start) / 1000
    const days = (Date.parse(range.end) / 1000 - start) / DAY + 1
    const step = days > 270 ? 7 : 1
    return evenly(Math.ceil(days / step), step * DAY, start + Math.ceil(days / step) * step * DAY)
  }
  if (time === 'today 1-m') return evenly(31, DAY, tomorrow)
  if (time === 'today 3-m') return evenly(92, DAY, tomorrow)
  const nextSunday = tomorrow + (6 - now.getUTCDay()) * DAY
  if (time === 'today 12-m') return evenly(53, 7 * DAY, nextSunday)
  if (time === 'today 5-y') return evenly(262, 7 * DAY, nextSunday)
  const months = (now.getUTCFullYear() - 2004) * 12 + now.getUTCMonth() + 1
  return Array.from({ length: months }, (_, index) => [Date.UTC(2004, index, 1) / 1000, Date.UTC(2004, index + 1, 1) / 1000])
}

/** 一个词在某一刻的热度。热词:开始前几乎没有,几小时冲到顶,再一天天回落,夜里少一些。 */
function heatAt(word: string, start: number, end: number, now: Date): number {
  const hot = HOT.findIndex(([term]) => term === word)
  const at = (start + end) / 2
  if (hot >= 0) {
    const since = at - (now.getTime() / 1000 - hoursAgo(hot) * HOUR)
    if (since < 0) return 0.03
    const rise = (1 + (hot % 4)) * HOUR
    const night = 1 + 0.25 * Math.sin((at / DAY) * 2 * Math.PI)
    return Math.min(1, since / rise) * Math.exp(-Math.max(0, since - rise) / ((10 + (hot % 5) * 8) * HOUR)) * night + 0.03
  }
  const month = new Date(at * 1000).getUTCMonth()
  const years = (now.getTime() / 1000 - at) / (365 * DAY)
  const seed = [...word].reduce((sum, letter) => sum + letter.charCodeAt(0), 0)
  const level = 0.25 + 0.75 * wobble(seed, 1)
  const night = 1 + 0.3 * Math.sin((at / DAY) * 2 * Math.PI)
  return level * (1 - 0.09 * years) * (1 + 0.6 * Math.cos(((month - 6) / 12) * 2 * Math.PI)) * (end - start < DAY ? night : 1)
}

function timeline({ keywords, time }: TrendsQuery, now: Date): TrendsPoint[] {
  const spans = periods(chartTime(time), now)
  const raw = spans.map(([start, end], index) => keywords.map((word, order) => Math.max(0, heatAt(word, start, end, now)) * (0.88 + 0.24 * wobble(order, index))))
  const peak = Math.max(...raw.flat())
  return spans.map(([start, end], index) => ({
    time: start,
    end,
    values: raw[index].map((value) => Math.round((value / peak) * 100)),
    ...(end > now.getTime() / 1000 ? { partial: true } : {}),
  }))
}

/** 一个词是相对最热的地区,几个词是各占多少(加起来 100) */
function regions({ keywords, geo }: TrendsQuery): TrendsRegion[] {
  return (geo === 'US' ? STATES : COUNTRIES).map((name, rank) => {
    if (keywords.length === 1) return { code: name, name, values: [Math.round(100 * 0.84 ** rank)] }
    const weights = keywords.map((_, word) => (word === 0 ? 2.2 : 1) * (0.6 + wobble(word, rank)))
    const total = weights.reduce((sum, weight) => sum + weight, 0)
    const shares = weights.map((weight) => Math.round((weight / total) * 100))
    shares[0] += 100 - shares.reduce((sum, share) => sum + share, 0)
    return { code: name, name, values: shares }
  })
}

function related({ keywords: [keyword] }: TrendsQuery): TrendsRelated {
  if (!keyword) {
    const words = HOT.slice(0, 25).map(([query]) => query)
    return {
      keyword: '',
      top: words.map((query, rank) => ({ query, value: Math.round(100 * 0.88 ** rank), change: 0 })),
      rising: [...words].reverse().map((query, rank) => ({ query, value: 0, change: rank < 3 ? 5000 : Math.round(2400 * 0.82 ** rank) + 40 })),
    }
  }
  return {
    keyword,
    top: TOP.map(([suffix, value]) => ({ query: `${keyword}${suffix}`, value, change: 0 })),
    rising: RISING.map(([suffix, change]) => ({ query: `${keyword}${suffix}`, value: 0, change })),
  }
}

const later = <T>(data: T) => new Promise<T>((resolve) => setTimeout(() => resolve(data), DELAY_MS))

export const demoCharts: ChartSource = {
  timeline: (query) => later(timeline(query, new Date())),
  regions: (query) => later(regions(query)),
  related: (query) => later(related(query)),
}
