import { formatHeat, formatPeak, formatPercent, formatRise, formatSince, formatVolume, valueAt } from './trendsFormat'

const local = (month: number, day: number, hour: number, minute = 0) => new Date(2026, month - 1, day, hour, minute).getTime()
const point = (ms: number) => ({ time: ms / 1000, end: ms / 1000 + 3600, values: [100] })

test('最高点:一天以内写钟点,更早加上几号;按天的写日期,按周和按月的写年月', () => {
  const now = local(12, 30, 21)
  expect(formatPeak(point(local(12, 30, 17)), 'time', now)).toBe('17:00')
  expect(formatPeak(point(local(12, 29, 4, 8)), 'time', now)).toBe('29日 04:08')
  const day = { time: Date.UTC(2025, 6, 6) / 1000, end: 0, values: [100] }
  expect(formatPeak(day, 'day', now)).toBe('7月6日')
  expect(formatPeak(day, 'week', now)).toBe('2025年7月')
  expect(formatPeak(day, 'month', now)).toBe('2025年7月')
})

test('热度:有人搜但不到 1 的写 <1,没有数据的写 0;平均不到 1 的也写 <1', () => {
  const hour = { values: [0, 0, 37], low: [true, false, false] }
  expect([0, 1, 2].map((index) => valueAt(hour, index))).toEqual(['<1', '0', '37'])
  expect([0, 0.4, 0.6, 36.5].map(formatHeat)).toEqual(['<1', '<1', '1', '37'])
})

test('涨跌和涨幅:上千的都分节,5000% 以上的涨幅写「暴增」', () => {
  expect([27.1349, 0.004, -0.284].map(formatPercent)).toEqual(['+2,713%', '0%', '−28%'])
  expect([1000, 4999, 5000].map(formatRise)).toEqual(['+1,000%', '+4,999%', '暴增'])
})

test('搜索量档位和开始的时间', () => {
  expect([500, 50_000, 2_000_000].map(formatVolume)).toEqual(['500+', '5万+', '200万+'])
  const now = local(12, 30, 21)
  expect([local(12, 30, 20, 59), local(12, 30, 20, 15), local(12, 29, 22), local(12, 25, 8)].map((ms) => formatSince(ms / 1000, now)))
    .toEqual(['1 分钟前', '45 分钟前', '23 小时前', '12月25日'])
})
