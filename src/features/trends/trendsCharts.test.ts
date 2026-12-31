import { chartSource, chartUrl, exploreUrl, parseChart, type LoadChart } from './trendsCharts'
import type { TrendsQuery } from './trendsProtocol'

const QUERY: TrendsQuery = { keywords: ['new year'], geo: 'US', time: 'now 7-d', property: 'web' }
const DAY = 86_400

/** 响应的样子取自 2026-12-30 嵌入图表页的真实响应,只留用得到的几行 */
const body = (data: object) => `)]}',\n${JSON.stringify({ default: data })}`
const timelineBody = (...rows: Array<[time: number, value: number[], isPartial?: true, hasData?: boolean[]]>) => body({
  timelineData: rows.map(([time, value, isPartial, hasData = value.map(() => true)]) => ({
    time: String(time), formattedTime: '2026年12月29日 20:20', value, hasData,
    formattedValue: value.map((heat, index) => (heat === 0 && hasData[index] ? '<1' : String(heat))),
    ...(isPartial ? { isPartial } : {}),
  })),
  averages: [],
})

describe('图表页的地址', () => {
  const params = (url: string) => {
    const { origin, pathname, searchParams } = new URL(url)
    return { page: origin + pathname, req: JSON.parse(searchParams.get('req') ?? ''), eq: searchParams.get('eq'), hl: searchParams.get('hl'), tz: searchParams.get('tz') }
  }

  it('曲线、地区和相关搜索各是一种图表,条件相同', () => {
    const req = { comparisonItem: [{ keyword: 'new year', geo: 'US', time: 'now 7-d' }], category: 0, property: '' }
    expect(params(chartUrl('timeline', QUERY))).toEqual({
      page: 'https://trends.google.com/trends/embed/explore/TIMESERIES', req, eq: 'date=now 7-d&geo=US&q=new year', hl: 'zh-CN',
      tz: String(new Date().getTimezoneOffset()),
    })
    expect(params(chartUrl('regions', QUERY))).toMatchObject({ page: 'https://trends.google.com/trends/embed/explore/GEO_MAP', req })
    expect(params(chartUrl('related', QUERY))).toMatchObject({ page: 'https://trends.google.com/trends/embed/explore/RELATED_QUERIES', req })
  })

  it('比较多个词时每个词一项;网页搜索以外的类型写在 property 里', () => {
    const { req, eq } = params(chartUrl('timeline', { keywords: ['露营', 'R&B'], geo: '', time: '2026-11-01 2026-11-30', property: 'youtube' }))
    expect(req).toEqual({
      comparisonItem: [{ keyword: '露营', geo: '', time: '2026-11-01 2026-11-30' }, { keyword: 'R&B', geo: '', time: '2026-11-01 2026-11-30' }],
      category: 0, property: 'youtube',
    })
    expect(eq).toBe('date=2026-11-01 2026-11-30&geo=&gprop=youtube&q=露营,R&B')
  })

  it('没有关键词是这段时间的热词', () => {
    expect(params(chartUrl('related', { ...QUERY, keywords: [], time: 'today 1-m' })).req.comparisonItem).toEqual([{ geo: 'US', time: 'today 1-m' }])
  })

  it('网站上的地址:是默认值的条件不写,今年换成日期', () => {
    expect(exploreUrl({ ...QUERY, keywords: ['露营', 'R&B'], property: 'news' }))
      .toBe('https://trends.google.com/explore?q=%E9%9C%B2%E8%90%A5,R%26B&date=now%207-d&geo=US&gprop=news&hl=zh-CN')
    vi.useFakeTimers({ now: new Date(2026, 11, 30, 12) })
    expect(exploreUrl({ keywords: [], geo: '', time: 'this-year', property: 'web' })).toBe('https://trends.google.com/explore?date=2026-01-01%202026-12-30&hl=zh-CN')
    vi.useRealTimers()
  })
})

describe('解析', () => {
  it('曲线:每个点到下一个点为止,最后一个按前一段的长度推;没统计完的标出来', () => {
    expect(parseChart('timeline', QUERY, timelineBody([1798543200, [58]], [1798543680, [63]], [1798544160, [100], true]))).toEqual([
      { time: 1798543200, end: 1798543680, values: [58] },
      { time: 1798543680, end: 1798544160, values: [63] },
      { time: 1798544160, end: 1798544640, values: [100], partial: true },
    ])
  })

  it('0 分两种:有人搜、但不到 1 的标出来;没有数据的不标', () => {
    expect(parseChart('timeline', QUERY, timelineBody([0, [0, 100]], [3600, [0, 40], undefined, [false, true]]))).toEqual([
      { time: 0, end: 3600, values: [0, 100], low: [true, false] },
      { time: 3600, end: 7200, values: [0, 40] },
    ])
  })

  it('没统计完的最后一段还没有数据时不要;有一个词有了就留着', () => {
    const times = (hasData: boolean[]) => parseChart('timeline', QUERY, timelineBody([0, [39, 8]], [3600, [0, 0], true, hasData])).map((point) => point.time)
    expect(times([false, false])).toEqual([0])
    expect(times([true, false])).toEqual([0, 3600])
  })

  it('按月的最后一个点到下个月 1 日为止', () => {
    const months = [Date.UTC(2026, 10, 1), Date.UTC(2026, 11, 1)].map((ms) => ms / 1000)
    expect(parseChart('timeline', QUERY, timelineBody([months[0], [16]], [months[1], [12], true])).at(-1)?.end).toBe(Date.UTC(2027, 0, 1) / 1000)
  })

  it('只有一个点按一天算;搜的人太少时一个点都没有', () => {
    expect(parseChart('timeline', QUERY, timelineBody([1798502400, [3, 5]]))).toEqual([{ time: 1798502400, end: 1798502400 + DAY, values: [3, 5] }])
    expect(parseChart('timeline', QUERY, timelineBody())).toEqual([])
  })

  it('地区:没有数据的不要;没有代号的用名字', () => {
    const row = { formattedValue: [''], maxValueIndex: 0 }
    expect(parseChart('regions', QUERY, body({
      geoMapData: [
        { ...row, geoCode: 'SG', geoName: '新加坡', value: [100], hasData: [true] },
        { ...row, geoCode: 'VG', geoName: '英属维尔京群岛', value: [0], hasData: [false] },
        { ...row, geoName: '夏威夷', value: [70], hasData: [true] },
        { ...row, geoCode: 'JP', geoName: '日本', value: [100, 0], hasData: [true, true] },
      ],
    }))).toEqual([
      { code: 'SG', name: '新加坡', values: [100] }, { code: '夏威夷', name: '夏威夷', values: [70] },
      { code: 'JP', name: '日本', values: [100, 0], low: [false, true] },
    ])
  })

  it('相关搜索:第一栏是热门,第二栏是上升;没有的一栏是空的', () => {
    const list = (...words: Array<[string, number]>) => ({ rankedKeyword: words.map(([query, value]) => ({ query, value, hasData: true, link: '/trends/explore' })) })
    expect(parseChart('related', QUERY, body({ rankedList: [list(['new year 2027', 100], ['2027', 97]), list(['times square', 90_000])] }))).toEqual({
      keyword: 'new year',
      top: [{ query: 'new year 2027', value: 100, change: 0 }, { query: '2027', value: 97, change: 0 }],
      rising: [{ query: 'times square', value: 0, change: 90_000 }],
    })
    expect(parseChart('related', { ...QUERY, keywords: [] }, body({ rankedList: [] }))).toEqual({ keyword: '', top: [], rising: [] })
  })

  it('不是认得的样子就说看不懂', () => {
    for (const odd of ['', '<!doctype html>', body({}), body({ geoMapData: null })]) {
      expect(() => parseChart('regions', QUERY, odd)).toThrow('Google 趋势：返回的数据看不懂，需要更新爪爪')
    }
  })
})

describe('取数', () => {
  const given = { status: 200, body: timelineBody([1798543200, [58]]) }
  const refused = { status: 429, body: '' }
  const setup = (...replies: Array<{ status: number; body: string } | Error>) => {
    const load = vi.fn<LoadChart>(async () => {
      const reply = replies.length > 1 ? replies.shift()! : replies[0]
      if (reply instanceof Error) throw reply
      return reply
    })
    const wait = vi.fn(async () => {})
    return { load, wait, source: chartSource(load, wait) }
  }

  it('一次就给:不等', async () => {
    const { load, wait, source } = setup(given)
    expect(await source.timeline(QUERY)).toHaveLength(1)
    expect(load.mock.calls).toEqual([[chartUrl('timeline', QUERY)]])
    expect(wait).not.toHaveBeenCalled()
  })

  it('被拒绝:隔两秒再开;连着三次都被拒绝才报错', async () => {
    const once = setup(refused, given)
    expect(await once.source.timeline(QUERY)).toHaveLength(1)
    expect(once.wait.mock.calls).toEqual([[2000]])
    const always = setup(refused)
    await expect(always.source.timeline(QUERY)).rejects.toThrow('Google 趋势：查得太频繁，隔一会儿再试')
    expect(always.load).toHaveBeenCalledTimes(3)
  })

  it('页面没打开:再试一次,还不行就说检查网络', async () => {
    const once = setup(new Error('timeout'), given)
    expect(await once.source.timeline(QUERY)).toHaveLength(1)
    const always = setup(new Error('timeout'))
    await expect(always.source.timeline(QUERY)).rejects.toThrow('打不开 Google 趋势，检查网络或代理后重试')
    expect(always.load).toHaveBeenCalledTimes(2)
  })

  it('给的不是数据:不重试,直接说看不懂', async () => {
    const { load, source } = setup({ status: 200, body: '<!doctype html>' })
    await expect(source.related(QUERY)).rejects.toThrow('返回的数据看不懂')
    expect(load).toHaveBeenCalledTimes(1)
  })
})
