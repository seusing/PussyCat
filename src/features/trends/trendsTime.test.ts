import { addDays, chartTime, commandTime, dayRange, hotSource, isCommandTime, timeLabel, untilNow } from './trendsTime'

const TODAY = '2026-12-24'
const local = (day: string) => new Date(`${day}T00:00:00`).getTime() / 1000

describe('时间范围', () => {
  it('自定义的一段要是两个存在的日期,先后不颠倒', () => {
    expect(dayRange('2026-11-01 2026-11-30')).toEqual({ start: '2026-11-01', end: '2026-11-30' })
    for (const time of ['now 7-d', 'today 1-m', 'all', '2026-11-30 2026-11-01', '2026-02-30 2026-03-01']) expect(dayRange(time), time).toBeNull()
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  })

  it('命令行里今年、去年换成日期;命令回来的时间不会是这两个', () => {
    expect(commandTime('this-year', TODAY)).toBe('2026-01-01 2026-12-24')
    expect(commandTime('last-year', TODAY)).toBe('2025-01-01 2025-12-31')
    expect(commandTime('now 7-d', TODAY)).toBe('now 7-d')
    expect(isCommandTime('2025-01-01 2025-12-31')).toBe(true)
    expect(isCommandTime('now 1-H')).toBe(true)
    expect(isCommandTime('this-year')).toBe(false)
    expect(isCommandTime('now 2-d')).toBe(false)
  })

  it('取图表时,一周以内的一段日期换成钟点:从第一天零点到最后一天结束(本地时间写成 UTC)', () => {
    const hour = (day: string) => new Date(local(day) * 1000).toISOString().slice(0, 13)
    expect(chartTime('2026-12-10 2026-12-10', TODAY)).toBe(`${hour('2026-12-10')} ${hour('2026-12-11')}`)
    expect(chartTime('2026-12-01 2026-12-07', TODAY)).toBe(`${hour('2026-12-01')} ${hour('2026-12-08')}`)
    expect(chartTime('2026-12-01 2026-12-08', TODAY)).toBe('2026-12-01 2026-12-08')
    expect(chartTime('this-year', '2027-01-01')).toBe(`${hour('2027-01-01')} ${hour('2027-01-02')}`)
    expect(chartTime('now 7-d', TODAY)).toBe('now 7-d')
  })

  it('是不是到现在为止:去年和早就结束的一段不是', () => {
    for (const time of ['now 7-d', 'today 5-y', 'all', 'this-year', '2026-12-01 2026-12-24']) expect(untilNow(time, TODAY), time).toBe(true)
    for (const time of ['last-year', '2026-12-01 2026-12-23']) expect(untilNow(time, TODAY), time).toBe(false)
  })

  it('写成字', () => {
    expect(timeLabel('now 2-d')).toBe('过去 48 小时')
    expect(timeLabel('2026-11-01 2026-11-30')).toBe('2026年11月1日–11月30日')
    expect(timeLabel('2025-12-01 2026-01-31')).toBe('2025年12月1日–2026年1月31日')
    expect(timeLabel('2026-12-10 2026-12-10')).toBe('2026年12月10日')
    expect(timeLabel('2025-01-01 2025-12-31')).toBe('2025 年')
  })
})

describe('热词从哪来', () => {
  it('最近 7 天的几档取「时下流行」,更长的去探索页', () => {
    expect(hotSource('now 2-d', true, TODAY)).toEqual({ kind: 'trending', hours: 48 })
    expect(hotSource('now 7-d', true, TODAY)).toEqual({ kind: 'trending', hours: 168 })
    expect(hotSource('today 1-m', true, TODAY)).toEqual({ kind: 'explore' })
    expect(hotSource('this-year', true, TODAY)).toEqual({ kind: 'explore' })
  })

  it('自定义:从 7 天前或更早开始的去探索页,单独一天也行;最近 6 天以内的从 7 天的榜里筛', () => {
    expect(hotSource('2026-12-17 2026-12-19', true, TODAY)).toEqual({ kind: 'explore' })
    expect(hotSource('2026-12-10 2026-12-10', true, TODAY)).toEqual({ kind: 'explore' })
    expect(hotSource('2026-12-18 2026-12-20', true, TODAY))
      .toEqual({ kind: 'trending', hours: 168, from: local('2026-12-18'), to: local('2026-12-21') })
  })

  it('全球和中国没有「时下流行」:过去 7 天去探索页,更短的没有', () => {
    expect(hotSource('now 7-d', false, TODAY)).toEqual({ kind: 'explore' })
    expect(hotSource('now 1-d', false, TODAY)).toEqual({ kind: 'none' })
    expect(hotSource('2026-12-20 2026-12-22', false, TODAY)).toEqual({ kind: 'none' })
  })
})
