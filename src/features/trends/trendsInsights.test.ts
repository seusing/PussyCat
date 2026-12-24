import { trendsInsights } from './trendsInsights'
import type { TrendsPoint, TrendsRelated, TrendsRegion, TrendsResult } from './trendsProtocol'
import type { TrendsTime } from './trendsTime'

const DAY = 86_400

/** 从 year 年 month 月(1–12)起的按月走势;每个元素是这个月各词的热度。最后再接一个没统计完的点。 */
function monthly(year: number, month: number, rows: number[][], partial = rows[rows.length - 1].map(() => 5)): TrendsPoint[] {
  const all = [...rows, partial]
  return all.map((values, index) => ({
    time: Date.UTC(year, month - 1 + index, 1) / 1000,
    end: Date.UTC(year, month + index, 1) / 1000,
    values,
    ...(index === all.length - 1 ? { partial: true } : {}),
  }))
}

/** 从 start(UTC 秒)起每 step 天一个点,最后一个没统计完。 */
function every(start: number, stepDays: number, rows: number[][]): TrendsPoint[] {
  return rows.map((values, index) => ({
    time: start + index * stepDays * DAY,
    end: start + (index + 1) * stepDays * DAY,
    values,
    ...(index === rows.length - 1 ? { partial: true } : {}),
  }))
}

const repeat = (count: number, values: number[]) => Array.from({ length: count }, () => values)

function result(keywords: string[], time: TrendsTime, timeline: TrendsPoint[], extra: { regions?: TrendsRegion[]; related?: TrendsRelated[] } = {}): TrendsResult {
  return { keywords, geo: '', time, property: 'web', url: 'https://trends.google.com/explore', timeline, regions: extra.regions ?? [], related: extra.related ?? [] }
}

const texts = (value: TrendsResult) => trendsInsights(value).map((line) => line.text)

// 过去 5 年:2021 年 12 月到 2026 年 11 月共 60 个整月,2026 年 12 月没统计完
const fiveYears = (rows: number[][]) => monthly(2021, 12, rows)

describe('一个词的走势:最近一段和紧挨着的前一段比', () => {
  it('过去 5 年比 12 个月:涨 20% 以上是「在涨」', () => {
    const lines = texts(result(['露营'], 'today 5-y', fiveYears([...repeat(36, [30]), ...repeat(12, [40]), ...repeat(12, [54])])))
    expect(lines).toContain('「露营」在涨：最近 12 个月比前 12 个月 +35%')
  })

  it('跌 20% 以上是「在跌」,其余是「平稳」', () => {
    expect(texts(result(['露营'], 'today 5-y', fiveYears([...repeat(36, [30]), ...repeat(12, [50]), ...repeat(12, [30])]))))
      .toContain('「露营」在跌：最近 12 个月比前 12 个月 −40%')
    expect(texts(result(['露营'], 'today 5-y', fiveYears([...repeat(36, [30]), ...repeat(12, [40]), ...repeat(12, [42])]))))
      .toContain('「露营」平稳：最近 12 个月比前 12 个月 +5%')
  })

  it('前一段几乎为 0、最近一段有量是「新出现」;两段都几乎为 0 照实说', () => {
    expect(texts(result(['露营'], 'today 5-y', fiveYears([...repeat(48, [0]), ...repeat(12, [20])]))))
      .toContain('「露营」是新出现的：前 12 个月几乎没人搜')
    expect(texts(result(['露营'], 'today 5-y', fiveYears([[100], ...repeat(59, [0])]))))
      .toContain('「露营」最近 12 个月几乎没人搜')
  })

  it('过去 30 天比 7 天,过去 90 天比 30 天,过去 12 个月比 3 个月', () => {
    const start = Date.UTC(2026, 10, 9) / 1000
    expect(texts(result(['露营'], 'today 1-m', every(start, 1, [...repeat(16, [30]), ...repeat(7, [40]), ...repeat(7, [60]), [10]]))))
      .toContain('「露营」在涨：最近 7 天比前 7 天 +50%')
    expect(texts(result(['露营'], 'today 3-m', every(start - 60 * DAY, 1, [...repeat(30, [50]), ...repeat(30, [50]), ...repeat(30, [40]), [10]]))))
      .toContain('「露营」在跌：最近 30 天比前 30 天 −20%')
    expect(texts(result(['露营'], 'today 12-m', every(Date.UTC(2025, 11, 7) / 1000, 7, [...repeat(26, [20]), ...repeat(13, [20]), ...repeat(13, [10]), [5]]))))
      .toContain('「露营」在跌：最近 3 个月比前 3 个月 −50%')
  })

  it('一周以内按小时比;自定义的一段早就结束了,说「最后」', () => {
    const start = Date.UTC(2026, 11, 17) / 1000
    expect(texts(result(['露营'], 'now 7-d', every(start, 1 / 24, [...repeat(144, [30]), ...repeat(24, [60]), [5]]))))
      .toContain('「露营」在涨：最近 24 小时比前 24 小时 +100%')
    expect(texts(result(['露营'], 'now 1-H', every(start, 1 / 1440, [...repeat(45, [40]), ...repeat(15, [20]), [5]]))))
      .toContain('「露营」在跌：最近 15 分钟比前 15 分钟 −50%')
    expect(texts(result(['露营'], '2025-11-01 2025-11-30', every(Date.UTC(2025, 10, 1) / 1000, 1, [...repeat(16, [30]), ...repeat(7, [40]), ...repeat(7, [60]), [5]]))))
      .toContain('「露营」在涨：最后 7 天比前 7 天 +50%')
  })

  it('自定义只有几天、一天一个点:不拿一两天比', () => {
    expect(texts(result(['露营'], '2025-11-01 2025-11-08', every(Date.UTC(2025, 10, 1) / 1000, 1, [...repeat(7, [30]), [60]]))).join('\n'))
      .not.toMatch(/在涨|在跌|平稳/)
  })

  it('没统计完的最后一个点不参与', () => {
    const rows = [...repeat(36, [30]), ...repeat(12, [40]), ...repeat(12, [40])]
    const lines = texts(result(['露营'], 'today 5-y', monthly(2021, 12, rows, [100])))
    expect(lines).toContain('「露营」平稳：最近 12 个月比前 12 个月 0%')
    expect(lines.join('\n')).not.toContain('冲高')
  })
})

describe('一个词的时间', () => {
  it('至少 3 个整年里最高点都在 7 月前后、7 月平均到总平均的 1.3 倍:「每年 7 月前后最热」,不再说最高在哪', () => {
    const rows = Array.from({ length: 60 }, (_, index) => {
      const month = (11 + index) % 12   // 0 = 1 月;第一个点是 12 月
      return [month === 6 ? 80 : month === 5 || month === 7 ? 50 : 30]
    })
    const lines = texts(result(['露营'], 'today 5-y', fiveYears(rows)))
    expect(lines).toContain('「露营」每年 7 月前后最热')
    expect(lines.join('\n')).not.toContain('最高在')
  })

  it('只看过去 5 年和 2004 年至今:过去 12 个月不说季节', () => {
    const rows = Array.from({ length: 52 }, (_, index) => [index % 13 === 0 ? 60 : 30])
    expect(texts(result(['露营'], 'today 12-m', every(Date.UTC(2025, 11, 7) / 1000, 7, [...rows, [5]]))).join('\n')).not.toContain('每年')
  })

  it('最高点是中位数的 3 倍以上、之后 8 个点平均不到一半:「某年某月突然冲高，很快回落」', () => {
    const rows = repeat(60, [20])
    rows[17] = [100]   // 2023 年 5 月
    const lines = texts(result(['露营'], 'today 5-y', fiveYears(rows)))
    expect(lines).toContain('「露营」2023年5月突然冲高，很快回落')
    expect(lines.join('\n')).not.toContain('最高在')
  })

  it('冲高落在最后 8 个点里:「最近突然冲高」,按周的写那一周', () => {
    const rows = [...repeat(51, [10]), [90], [5]]
    expect(texts(result(['露营'], 'today 12-m', every(Date.UTC(2025, 11, 7) / 1000, 7, rows))))
      .toContain('「露营」最近突然冲高（2026年11月29日那周）')
  })

  it('既没有季节也没有冲高:说最高在哪', () => {
    const rows = Array.from({ length: 60 }, (_, index) => [20 + Math.round(index / 2)])
    expect(texts(result(['露营'], 'today 5-y', fiveYears(rows)))).toContain('「露营」最高在 2026年11月')
  })

  it('全是 0:只说没有数据', () => {
    expect(texts(result(['冷门词'], 'today 5-y', fiveYears(repeat(60, [0]))))).toEqual(['「冷门词」搜的人太少，Google 没有数据'])
  })
})

describe('比较多个词', () => {
  it('按整段平均排出倍数;相差不到 1.1 倍写「差不多」;每个词只出一条走势', () => {
    const lines = texts(result(['露营', '徒步', '飞盘'], 'today 5-y', fiveYears(repeat(60, [46, 20, 19]))))
    expect(lines[0]).toBe('搜索量：「露营」大约是「徒步」的 2.3 倍，「徒步」和「飞盘」差不多')
    expect(lines.filter((line) => line.startsWith('「露营」'))).toEqual(['「露营」平稳：最近 12 个月比前 12 个月 0%'])
  })

  it('涨得最快的词:变化最大且至少 +20%;新出现的排最前', () => {
    const rows = [...repeat(36, [40, 10]), ...repeat(12, [40, 10]), ...repeat(12, [44, 22])]
    expect(texts(result(['露营', '徒步'], 'today 5-y', fiveYears(rows)))).toContain('涨得最快的是「徒步」（+120%）')
    const fresh = [...repeat(48, [40, 10, 0]), ...repeat(12, [44, 22, 5])]
    expect(texts(result(['露营', '徒步', '飞盘'], 'today 5-y', fiveYears(fresh)))).toContain('涨得最快的是「飞盘」（新出现）')
  })

  it('没有词涨到 +20% 就不说谁涨得最快;没有数据的词不进倍数', () => {
    const lines = texts(result(['露营', '冷门词'], 'today 5-y', fiveYears(repeat(60, [40, 0]))))
    expect(lines.join('\n')).not.toContain('涨得最快')
    expect(lines.join('\n')).not.toContain('搜索量')
    expect(lines).toContain('「冷门词」搜的人太少，Google 没有数据')
  })

  it('每行记着说的是第几个词,行首按它标颜色', () => {
    const insights = trendsInsights(result(['露营', '徒步'], 'today 5-y', fiveYears(repeat(60, [46, 20]))))
    expect(insights.find((line) => line.text.startsWith('「徒步」'))?.keyword).toBe(1)
    expect(insights.find((line) => line.id === 'ratio')?.keyword).toBeUndefined()
  })
})

describe('地区和相关搜索', () => {
  const rows = repeat(60, [30])

  it('只查一个词时说搜得最多的三个地区', () => {
    const regions = [
      { code: 'MY', name: '马来西亚', values: [21] }, { code: 'CN', name: '中国', values: [100] },
      { code: 'MO', name: '澳门', values: [18] }, { code: 'TW', name: '台湾', values: [9] }, { code: 'XX', name: '没人搜', values: [0] },
    ]
    expect(texts(result(['露营'], 'today 5-y', fiveYears(rows), { regions }))).toContain('搜得最多的地区：中国、马来西亚、澳门')
    expect(texts(result(['露营', '徒步'], 'today 5-y', fiveYears(repeat(60, [30, 20])), { regions: [{ code: 'CN', name: '中国', values: [60, 40] }] })).join('\n'))
      .not.toContain('地区')
  })

  it('每个词上升最快的前三条相关搜索,涨幅 5000% 写「暴增」', () => {
    const related = [{
      keyword: '露营',
      top: [{ query: '露营地', value: 100, change: 30 }],
      rising: [
        { query: '一起露营吧', value: 8, change: 5000 }, { query: '露营灯', value: 12, change: 450 },
        { query: '露营车', value: 30, change: 300 }, { query: '露营椅', value: 5, change: 120 },
      ],
    }]
    expect(texts(result(['露营'], 'today 5-y', fiveYears(rows), { related })))
      .toContain('「露营」上升最快的相关搜索：一起露营吧（暴增）、露营灯（+450%）、露营车（+300%）')
  })
})
