import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { HostBridge, RunRequest } from '../../host/types'
import { useAppStore } from '../../store/appStore'
import { TrendsPanel } from './TrendsPanel'
import { resetChartsForTests, useCharts } from './chartsStore'
import type { ChartSource } from './trendsCharts'
import type { TrendsPoint, TrendsQuery, TrendsRelated } from './trendsProtocol'
import { resetTrendsForTests, useTrends } from './trendsStore'
import { dayOf } from './trendsTime'
import type { LoadTrending, TrendingWord } from './trending'

const chartLib = vi.hoisted(() => {
  const setData = vi.fn()
  const addSeries = vi.fn(() => ({ setData }))
  const createChart = vi.fn(() => ({
    addSeries,
    timeScale: () => ({ fitContent: vi.fn() }),
    subscribeCrosshairMove: vi.fn(),
    remove: vi.fn(),
  }))
  return { setData, addSeries, createChart }
})

vi.mock('lightweight-charts', () => ({
  createChart: chartLib.createChart,
  AreaSeries: 'AreaSeries',
  LineSeries: 'LineSeries',
  ColorType: { Solid: 'solid' },
  CrosshairMode: { Normal: 0 },
  LineStyle: { Solid: 0 },
}))
// 转盘直接跳到位,停在哪个词可以当场断言
vi.mock('motion/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('motion/react')>()),
  useReducedMotion: () => true,
}))

const QUERY: TrendsQuery = { keywords: ['露营'], geo: 'US', time: 'today 5-y', property: 'web' }

/** 24 个月的曲线:第一个词第二年从 20 涨到 30,别的词一直是 10;最后一个月没统计完 */
const twoYears = ({ keywords }: TrendsQuery): TrendsPoint[] => Array.from({ length: 24 }, (_, index) => ({
  time: Date.UTC(2025, index, 1) / 1000,
  end: Date.UTC(2025, index + 1, 1) / 1000,
  values: keywords.map((_, word) => (word > 0 ? 10 : index < 12 ? 20 : 30)),
  ...(index === 23 ? { partial: true } : {}),
}))
const relatedTo = ({ keywords: [keyword = ''] }: TrendsQuery): TrendsRelated => ({
  keyword,
  top: [{ query: `${keyword}地`, value: 100, change: 0 }, { query: `${keyword}椅`, value: 40, change: 0 }],
  rising: [{ query: `一起${keyword}吧`, value: 0, change: 90_000 }, { query: `${keyword}灯`, value: 0, change: 450 }],
})

const source: { [Kind in keyof ChartSource]: ReturnType<typeof vi.fn<ChartSource[Kind]>> } = { timeline: vi.fn(), regions: vi.fn(), related: vi.fn() }
let started: RunRequest[]
let cancelled: string[]

function bind(loadTrending: LoadTrending = async () => []) {
  const host: HostBridge = {
    startCommand: async (request) => {
      started.push(request)
      return { runId: request.runId }
    },
    cancelCommand: async (runId) => { cancelled.push(runId) },
    onOutput: () => () => {},
    onDone: () => () => {},
  }
  useTrends.getState().bindHost(host, loadTrending)
  useCharts.getState().bindSource(source)
}
/** 直接打开一个详情 */
const openDetail = (patch: Partial<TrendsQuery> = {}) => {
  bind()
  useTrends.getState().open({ ...QUERY, ...patch })
  return render(<TrendsPanel />)
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  resetTrendsForTests()
  resetChartsForTests()
  useAppStore.setState({ activeModule: 'trends' })
  started = []
  cancelled = []
  source.timeline.mockImplementation(async (query) => twoYears(query))
  source.regions.mockImplementation(async ({ keywords }) => [
    { code: 'US-CA', name: '加利福尼亚州', values: keywords.length > 1 ? [42, 58] : [21] },
    { code: 'US-HI', name: '夏威夷', values: keywords.length > 1 ? [100, 0] : [100] },
  ])
  source.related.mockImplementation(async (query) => relatedTo(query))
})

/** 正在看的那一页;别的页留在后面,藏着 */
const shown = () => within(document.querySelector<HTMLElement>('.trends-body:not([hidden])')!)
const region = (name: string) => screen.getByRole('region', { name })
const choose = async (label: string, option: string) => {
  await userEvent.click(screen.getByRole('combobox', { name: label }))
  await userEvent.click(screen.getByRole('option', { name: option }))
}
const texts = (elements: HTMLElement[]) => elements.map((element) => element.textContent)
const barWidth = (row: HTMLElement) => row.querySelector<HTMLElement>('.trends-bar')?.style.width
// 同一刻开始的词按给的先后排
const START = Date.now() / 1000 - 7200
const hotWord = (term: string, patch: Partial<TrendingWord> = {}): TrendingWord =>
  ({ term, start: START, volume: 1000, growth: 1000, categories: [11], ...patch })
const hotWords = (count: number) => Array.from({ length: count }, (_, index) => hotWord(`词${index}`))

test('不在这一页时不取数', async () => {
  useAppStore.setState({ activeModule: 'agent' })
  const load = vi.fn(async () => hotWords(2))
  bind(load)
  render(<TrendsPanel />)
  expect(load).not.toHaveBeenCalled()
  act(() => useAppStore.setState({ activeModule: 'trends' }))
  await waitFor(() => expect(load).toHaveBeenCalledWith('US', 168))
})

describe('搜索', () => {
  const wheel = () => screen.getByRole('slider', { name: '热词' })
  const input = () => screen.getByRole('textbox', { name: '关键词' })
  const openSearch = () => userEvent.click(screen.getByRole('button', { name: '搜索关键词' }))
  const landed = (word: string) => waitFor(() => expect(wheel()).toHaveAttribute('aria-valuetext', word))
  const title = () => screen.getAllByRole('heading')[0].textContent

  test('转盘停在搜得最多的词上;点中间那一行,在原地输入,里面是停着的那个词,回车看它的详情;返回时转盘在原处', async () => {
    bind(async () => [hotWord('navidad', { volume: 100_000 }), hotWord('lakers', { volume: 2_000_000 }), hotWord('cuba')])
    render(<TrendsPanel />)
    await landed('lakers')
    expect(wheel()).toHaveTextContent('lakers200万+')
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    fireEvent.keyDown(wheel(), { key: 'ArrowDown' })
    await openSearch()
    expect(input()).toHaveValue('navidad')
    expect(input()).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    expect(screen.getByRole('heading', { name: 'navidad' })).toBeInTheDocument()
    expect(useTrends.getState().trail).toEqual([{ keywords: ['navidad'], geo: 'US', time: 'now 7-d', property: 'web' }])
    await userEvent.click(screen.getByRole('button', { name: '返回' }))
    expect(wheel()).toHaveAttribute('aria-valuetext', 'navidad')
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })

  test('多个词用逗号隔开,超过 5 个先提示;Esc 收起,焦点回到中间那一行', async () => {
    bind(async () => hotWords(3))
    render(<TrendsPanel />)
    await landed('词0')
    await openSearch()
    await userEvent.keyboard('露营，徒步,飞盘,钓鱼,滑雪,冲浪{Enter}')
    expect(screen.getByRole('alert')).toHaveTextContent('最多比较 5 个词')
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: '搜索关键词' })).toHaveFocus())
    await openSearch()
    await userEvent.keyboard('露营，徒步{Enter}')
    expect(title()).toBe('露营、徒步')
  })

  test('点别处就收起;改过还没查的留着', async () => {
    bind(async () => hotWords(3))
    render(<TrendsPanel />)
    await landed('词0')
    await openSearch()
    await userEvent.click(screen.getByRole('tab', { name: '搜索' }))
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    await openSearch()
    await userEvent.keyboard('露营')
    await choose('地区', '日本')
    expect(input()).toHaveValue('露营')
  })

  test('「最近」写出和现在选着的不一样的条件,点一下就看', async () => {
    useTrends.setState({ recent: [{ ...QUERY, time: 'now 7-d' }, { ...QUERY, geo: 'JP', property: 'youtube' }] })
    bind(async () => hotWords(3))
    render(<TrendsPanel />)
    await landed('词0')
    await openSearch()
    const recent = screen.getByRole('group', { name: '最近' })
    expect(texts(within(recent).getAllByRole('button'))).toEqual(['露营', '露营 · 日本 · 过去 5 年 · YouTube 搜索'])
    await userEvent.click(within(recent).getAllByRole('button')[1])
    expect(useTrends.getState().trail).toEqual([{ ...QUERY, geo: 'JP', property: 'youtube' }])
  })

  test('更长的时间:转盘上是涨得最快的词和涨幅;点开看同样这段时间', async () => {
    source.related.mockResolvedValue({ keyword: '', top: [{ query: 'weather', value: 100, change: 0 }], rising: [{ query: 'clint eastwood', value: 0, change: 90_000 }, { query: 'michael caine', value: 0, change: 2000 }] })
    bind()
    render(<TrendsPanel />)
    await choose('时间', '过去 30 天')
    await landed('clint eastwood')
    expect(source.related).toHaveBeenCalledWith({ keywords: [], geo: 'US', time: 'today 1-m', property: 'web' })
    expect(wheel()).toHaveTextContent('clint eastwood暴增')
    expect(wheel()).toHaveTextContent('michael caine+2,000%')
    await openSearch()
    await userEvent.keyboard('{Enter}')
    expect(useTrends.getState().trail[0]).toMatchObject({ keywords: ['clint eastwood'], time: 'today 1-m' })
  })

  test('取不到热词:说明原因,点重试再取;这时搜索框一直开着,照样能查', async () => {
    bind(vi.fn().mockRejectedValueOnce(new Error('连不上 Google 趋势，检查网络或代理后重试')).mockResolvedValue([]))
    render(<TrendsPanel />)
    expect(await screen.findByRole('alert')).toHaveTextContent('连不上 Google 趋势，检查网络或代理后重试')
    await userEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await shown().findByText('这段时间没有热词')).toBeInTheDocument()
    await userEvent.type(input(), '露营{Enter}')
    expect(title()).toBe('露营')
  })

  test('换成没有短时间榜的地区:过去 24 小时改成过去 7 天', async () => {
    bind()
    useTrends.getState().setHome({ time: 'now 1-d' })
    render(<TrendsPanel />)
    await choose('地区', '全球')
    expect(useTrends.getState().home).toMatchObject({ geo: '', time: 'now 7-d' })
    await userEvent.click(screen.getByRole('combobox', { name: '时间' }))
    expect(screen.queryByRole('option', { name: '过去 24 小时' })).not.toBeInTheDocument()
  })

  test('自定义日期:最近几天的从 7 天的榜里按开始时间筛;换成全球就说没有', async () => {
    const noon = (daysAgo: number) => new Date(new Date().setHours(12, 0, 0, 0) - daysAgo * 86_400_000).getTime() / 1000
    bind(async () => [3, 2, 5].map((daysAgo) => hotWord(`${daysAgo} 天前`, { start: noon(daysAgo), volume: 1000 * (10 - daysAgo) })))
    useTrends.getState().setHome({ time: `${dayOf(new Date(noon(3) * 1000))} ${dayOf(new Date(noon(2) * 1000))}` })
    render(<TrendsPanel />)
    await landed('2 天前')
    expect(wheel()).toHaveAttribute('aria-valuemax', '1')
    await choose('地区', '全球')
    expect(shown().getByText('这个地区没有最近几天的热词，换成过去 7 天或更早的时间')).toBeInTheDocument()
  })
})

describe('概览', () => {
  const showOverview = () => userEvent.click(screen.getByRole('tab', { name: '概览' }))
  /** 7 天的曲线:前面都是 4,最后 6 小时是 20 */
  const lately = async ({ keywords }: TrendsQuery): Promise<TrendsPoint[]> => {
    const end = Math.ceil(Date.now() / 3_600_000) * 3600
    return Array.from({ length: 168 }, (_, index) => ({
      time: end - (168 - index) * 3600, end: end - (167 - index) * 3600, values: keywords.map(() => (index < 162 ? 4 : 20)),
    }))
  }

  test('搜得最多的 12 个词各一张卡:搜索量、曲线、涨幅、什么时候开始;点开看同样这段时间的详情', async () => {
    source.timeline.mockImplementation(lately)
    bind(async () => [...hotWords(12), hotWord('lakers', { volume: 2_000_000, growth: 400 })])
    render(<TrendsPanel />)
    await showOverview()
    const cards = await within(region('热词')).findAllByRole('button', { name: /涨幅/ })
    expect(cards).toHaveLength(12)
    await waitFor(() => expect(cards[0]).toHaveTextContent(/^lakers200万\+\+400% 涨幅2 小时前 开始\+400% 近 6 小时\d\d:00 最高$/))
    expect(source.timeline.mock.calls.slice(0, 2).map(([query]) => query)).toEqual([
      { keywords: ['lakers'], geo: 'US', time: 'now 7-d', property: 'web' }, { keywords: ['词0'], geo: 'US', time: 'now 7-d', property: 'web' },
    ])
    await userEvent.click(cards[0])
    expect(useTrends.getState().trail).toEqual([{ keywords: ['lakers'], geo: 'US', time: 'now 7-d', property: 'web' }])
    expect(screen.getByRole('heading', { name: 'lakers' })).toBeInTheDocument()
  })

  test('前五个词放在一张图里比,「看详情」看这五个', async () => {
    bind(async () => hotWords(7))
    render(<TrendsPanel />)
    await showOverview()
    await waitFor(() => expect(chartLib.addSeries).toHaveBeenCalledTimes(5))
    expect(texts(within(region('热度对比')).getAllByRole('listitem'))).toEqual(['词0', '词1', '词2', '词3', '词4'])
    await userEvent.click(within(region('热度对比')).getByRole('button', { name: '看详情' }))
    expect(useTrends.getState().trail[0].keywords).toEqual(['词0', '词1', '词2', '词3', '词4'])
  })

  test('没上卡片的词列成表,横条以表里最大的为满;先列 50 个', async () => {
    bind(async () => [
      ...Array.from({ length: 12 }, (_, index) => hotWord(`大${index}`, { volume: 1_000_000 })),
      hotWord('navidad', { volume: 100_000, growth: 300 }), hotWord('cvs', { volume: 50_000 }), ...hotWords(55),
    ])
    render(<TrendsPanel />)
    await showOverview()
    const table = await screen.findByRole('list', { name: '词' })
    expect(within(table).getAllByRole('listitem')).toHaveLength(50)
    expect(barWidth(within(table).getByRole('button', { name: 'navidad 10万+ 2 小时前 +300%' }))).toBe('100%')
    expect(barWidth(within(table).getByRole('button', { name: 'cvs 5万+ 2 小时前 +1,000%' }))).toBe('50%')
    await userEvent.click(screen.getByRole('button', { name: '再看 7 个' }))
    expect(within(table).getAllByRole('listitem')).toHaveLength(57)
    await userEvent.click(within(table).getByRole('button', { name: /^cvs/ }))
    expect(screen.getByRole('heading', { name: 'cvs' })).toBeInTheDocument()
  })

  test('分类:写各占多少,点一类只看它,再点看全部;在上面的菜单里选也一样', async () => {
    bind(async () => [17, 17, 17, 4, 4, 10, 10, 3, 20, 6].map((id, index) => hotWord(`词${index}`, { categories: [id] })))
    render(<TrendsPanel />)
    await showOverview()
    const card = await screen.findByRole('region', { name: '分类' })
    const cards = () => within(region('热词')).getAllByRole('button', { name: /涨幅/ }).length
    expect(texts(within(card).getAllByRole('listitem'))).toEqual(['体育30%', '娱乐20%', '法律与政府20%', '商业与金融10%', '气候10%', '其余10%'])
    expect(cards()).toBe(10)
    await userEvent.click(within(card).getByRole('button', { name: /^体育/ }))
    expect(cards()).toBe(3)
    expect(within(card).getByRole('button', { name: /^体育/ })).toHaveAttribute('aria-pressed', 'true')
    expect(texts(within(card).getAllByRole('listitem'))[0]).toBe('体育30%')
    await userEvent.click(within(card).getByRole('button', { name: /^体育/ }))
    expect(cards()).toBe(10)
    await choose('分类', '游戏')
    expect(cards()).toBe(1)
    expect(texts(within(region('搜索量')).getAllByRole('listitem'))).toEqual(['1000–1万100%'])
    expect(texts(within(region('什么时候火的')).getAllByRole('listitem'))).toEqual(['24 小时内100%'])
    await choose('分类', '科学')
    expect(screen.getByText('没有这一类的热词')).toBeInTheDocument()
  })

  test('更长的时间:卡片是涨得最快的词,下面上升和热门各一张表;没有分类', async () => {
    source.related.mockResolvedValue({
      keyword: '',
      top: [{ query: 'weather', value: 100, change: 0 }, { query: 'nfl', value: 40, change: 0 }],
      rising: [{ query: 'clint eastwood', value: 0, change: 90_000 }, { query: 'michael caine', value: 0, change: 2000 }],
    })
    bind()
    useTrends.getState().setHome({ time: 'today 5-y' })
    render(<TrendsPanel />)
    await showOverview()
    const cards = () => within(region('热词')).getAllByRole('button', { name: /平时/ })
    await waitFor(() => expect(texts(cards())).toEqual([
      'clint eastwood暴增+50% 近 12 个月2026年12月 最高30 现在25 平时', 'michael caine+2,000%+50% 近 12 个月2026年12月 最高30 现在25 平时',
    ]))
    const rising = screen.getByRole('list', { name: '上升' })
    expect(barWidth(within(rising).getByRole('button', { name: 'clint eastwood 暴增' }))).toBe('100%')
    expect(barWidth(within(rising).getByRole('button', { name: 'michael caine +2,000%' }))).toBe('40%')
    expect(barWidth(within(screen.getByRole('list', { name: '热门' })).getByRole('button', { name: 'nfl 40' }))).toBe('40%')
    expect(screen.queryByRole('region', { name: '分类' })).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: '分类' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: '在 Google 趋势里打开 ↗' })).toHaveAttribute('href', 'https://trends.google.com/explore?date=today%205-y&geo=US&hl=zh-CN')
    // 早就结束的一段不说「近」和「现在」
    act(() => useTrends.getState().setHome({ time: 'last-year' }))
    await waitFor(() => expect(texts(cards())[0]).toBe('clint eastwood暴增+50% 最后 12 个月2026年12月 最高30 结束时25 平时'))
  })

  test('重新取:榜和曲线都再取一次;点开详情再回来不重取', async () => {
    const load = vi.fn(async () => hotWords(1))
    bind(load)
    render(<TrendsPanel />)
    await showOverview()
    await userEvent.click(await within(region('热词')).findByRole('button', { name: /涨幅/ }))
    await screen.findByRole('region', { name: '热度' })
    await userEvent.click(screen.getByRole('button', { name: '返回' }))
    expect(load).toHaveBeenCalledTimes(1)
    const refresh = screen.getByRole('button', { name: '重新取' })
    await waitFor(() => expect(refresh).toBeEnabled())
    source.timeline.mockClear()
    await userEvent.click(refresh)
    expect(load).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(source.timeline).toHaveBeenCalledTimes(1))
  })
})

describe('详情', () => {
  const tiles = () => screen.getAllByRole('button', { name: /最近|正在取|没有数据/ })

  test('一个词:结论、曲线、四段时间的走势、地区和相关搜索;页脚写数据来源和更新时间', async () => {
    openDetail()
    const insights = screen.getByRole('list', { name: '结论' })
    await waitFor(() => expect(texts(within(insights).getAllByRole('listitem'))).toEqual([
      '「露营」在涨：最近 12 个月比前 12 个月 +50%',
      '「露营」最高在 2026年12月',
      '搜得最多的地区：夏威夷、加利福尼亚州',
      '上升最快的相关搜索：一起露营吧（暴增）、露营灯（+450%）',
    ]))
    expect(chartLib.addSeries).toHaveBeenCalledTimes(1)
    expect(chartLib.setData.mock.calls[0][0]).toHaveLength(24)
    expect(texts(tiles())).toEqual(['过去 24 小时', '过去 7 天', '过去 90 天', '过去 5 年'].map((label) => `${label}30+50%最近 12 个月比前 12 个月`))
    expect(within(region('地区')).getAllByRole('listitem').map((row) => [row.textContent, barWidth(row)])).toEqual([['夏威夷100', '100%'], ['加利福尼亚州21', '21%']])
    expect(barWidth(within(region('相关搜索')).getByRole('button', { name: '一起露营吧 暴增' }))).toBe('100%')
    expect(within(region('相关搜索')).getByRole('button', { name: '露营椅 40' })).toBeInTheDocument()
    expect(screen.getByText(/^数据来自 Google 趋势 · \d+月\d+日 \d\d:\d\d 更新$/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '在 Google 趋势里打开 ↗' })).toHaveAttribute('href', 'https://trends.google.com/explore?q=%E9%9C%B2%E8%90%A5&date=today%205-y&geo=US&hl=zh-CN')
    expect(screen.getByRole('link', { name: '看新闻 ↗' })).toHaveAttribute('href', 'https://news.google.com/search?q=%E9%9C%B2%E8%90%A5&gl=US')
  })

  test('先取上面的曲线,再取四段走势、地区和相关搜索;和上面一样的那段不重取', async () => {
    openDetail({ time: 'now 7-d' })
    await waitFor(() => expect(source.related).toHaveBeenCalled())
    expect(source.timeline.mock.calls.map(([query]) => query.time)).toEqual(['now 7-d', 'now 1-d', 'today 3-m', 'today 5-y'])
    expect(source.regions).toHaveBeenCalledTimes(1)
  })

  test('点一段时间:曲线换成这一段,这张卡标着选中', async () => {
    openDetail()
    await waitFor(() => expect(tiles()[3]).toHaveAttribute('aria-pressed', 'true'))
    await userEvent.click(tiles()[0])
    expect(useTrends.getState().trail).toEqual([{ ...QUERY, time: 'now 1-d' }])
    expect(screen.getByRole('combobox', { name: '时间' })).toHaveTextContent('过去 24 小时')
    expect(tiles().map((tile) => tile.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false', 'false'])
  })

  test('换地区、时间、类型:用新的条件取', async () => {
    openDetail()
    await choose('地区', '日本')
    await choose('搜索类型', 'YouTube 搜索')
    await choose('时间', '自定义')
    fireEvent.change(screen.getByLabelText('开始日期'), { target: { value: '2025-11-01' } })
    fireEvent.change(screen.getByLabelText('结束日期'), { target: { value: '2025-10-20' } })
    const query = { ...QUERY, geo: 'JP', property: 'youtube', time: '2025-10-20 2025-10-20' }
    expect(useTrends.getState().trail).toEqual([query])
    await waitFor(() => expect(source.timeline).toHaveBeenCalledWith(query))
  })

  test('点一条相关搜索:看它的详情,地区、时间和类型不变;返回到原来的词', async () => {
    openDetail({ geo: 'JP', property: 'news' })
    await userEvent.click(await screen.findByRole('button', { name: '露营灯 +450%' }))
    expect(screen.getByRole('heading', { name: '露营灯' })).toBeInTheDocument()
    expect(useTrends.getState().trail[1]).toEqual({ ...QUERY, keywords: ['露营灯'], geo: 'JP', property: 'news' })
    await userEvent.click(screen.getByRole('button', { name: '返回' }))
    expect(screen.getByRole('heading', { name: '露营' })).toBeInTheDocument()
  })

  test('比较多个词:图例、每个词一张走势卡、地区按各词占多少分段;相关搜索一次看一个词的', async () => {
    openDetail({ keywords: ['露营', '徒步'] })
    await waitFor(() => expect(texts(tiles())).toEqual(['露营30+50%最近 12 个月比前 12 个月', '徒步100%最近 12 个月比前 12 个月']))
    expect(texts(within(screen.getByRole('list', { name: '结论' })).getAllByRole('listitem')))
      .toEqual(['搜索量：「露营」大约是「徒步」的 2.5 倍', '涨得最快的是「露营」（+50%）'])
    expect(texts(within(screen.getByRole('list', { name: '图例' })).getAllByRole('listitem'))).toEqual(['露营', '徒步'])
    expect(chartLib.addSeries).toHaveBeenCalledTimes(2)
    expect(await within(region('地区')).findByTitle('露营 42% · 徒步 58%')).toHaveTextContent('42%58%')
    expect(within(region('地区')).getByTitle('露营 100% · 徒步 0%')).toHaveTextContent('100%')
    expect(await screen.findByRole('button', { name: '露营灯 +450%' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: '徒步' }))
    expect(await screen.findByRole('button', { name: '徒步灯 +450%' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '露营灯 +450%' })).not.toBeInTheDocument()
    await userEvent.click(tiles()[1])
    expect(useTrends.getState().trail[1]).toEqual({ ...QUERY, keywords: ['徒步'] })
  })

  test('地区先列 10 个,点「全部」再列完', async () => {
    source.regions.mockResolvedValue(Array.from({ length: 14 }, (_, index) => ({ code: `${index}`, name: `地区${index}`, values: [index] })))
    openDetail()
    const rows = () => texts(within(region('地区')).getAllByRole('listitem'))
    await userEvent.click(await screen.findByRole('button', { name: '全部 13 个地区' }))
    expect(rows()).toHaveLength(13)
    await userEvent.click(screen.getByRole('button', { name: '收起' }))
    expect(rows()).toHaveLength(10)
    expect(rows()[0]).toBe('地区1313')
  })

  test('表格:新的在上,没统计完的点标出来;不到 1 的热度写 <1', async () => {
    source.timeline.mockImplementation(async (query) => [{ time: Date.UTC(2024, 11, 1) / 1000, end: Date.UTC(2025, 0, 1) / 1000, values: [0], low: [true] }, ...twoYears(query)])
    openDetail()
    await userEvent.click(await screen.findByRole('button', { name: '表格' }))
    const rows = within(screen.getByRole('table')).getAllByRole('row')
    expect(rows[1]).toHaveTextContent('2026年12月（还没统计完）30')
    expect(rows[2]).toHaveTextContent('2026年11月30')
    expect(rows.at(-1)).toHaveTextContent('2024年12月<1')
  })

  test('搜的人太少:每一处都写明没有数据,没有结论', async () => {
    source.timeline.mockResolvedValue([])
    source.regions.mockResolvedValue([])
    source.related.mockImplementation(async ({ keywords: [keyword] }) => ({ keyword, top: [], rising: [] }))
    openDetail()
    expect(await screen.findByText('搜的人太少，没有相关搜索')).toBeInTheDocument()
    expect(screen.getByText('搜的人太少，Google 没有数据')).toBeInTheDocument()
    expect(screen.getByText('没有地区数据')).toBeInTheDocument()
    expect(texts(tiles())[0]).toBe('过去 24 小时—搜的人太少，没有数据')
    expect(within(screen.getByRole('list', { name: '结论' })).queryByRole('listitem')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '表格' })).not.toBeInTheDocument()
  })

  test('没取到:说明原因,点重试接着取', async () => {
    source.timeline.mockRejectedValueOnce(new Error('Google 趋势：查得太频繁，隔一会儿再试'))
    openDetail()
    expect(await screen.findByRole('alert')).toHaveTextContent('Google 趋势：查得太频繁，隔一会儿再试')
    await userEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText(/在涨/)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  test('没取到时可以用 Chrome 查:写着正在打开,窗口被挡住时提示切到前面,查到了就显示', async () => {
    source.timeline.mockRejectedValue(new Error('Google 趋势：查得太频繁，隔一会儿再试'))
    openDetail()
    await userEvent.click(await screen.findByRole('button', { name: '用 Chrome 查' }))
    expect(started[0].argv).toEqual(['google-trends', 'explore', '露营', '--geo', 'US', '-f', 'json'])
    expect(shown().getByText('正在 Chrome 里打开 Google 趋势…')).toBeInTheDocument()
    const { runId } = started[0]
    act(() => useTrends.getState().handleOutput({ runId, seq: 1, at: 1, stream: 'stderr', text: 'google-trends: window-hidden' }))
    expect(shown().getByText('Chrome 里的查询窗口被挡住了：点一下任务栏里的 Chrome，把它切到最前面')).toBeInTheDocument()
    source.timeline.mockImplementation(async (query) => twoYears(query))
    act(() => useTrends.getState().handleDone({ runId, at: 1, outcome: 'success', result: [{ ...QUERY, timeline: twoYears(QUERY), regions: [], related: [relatedTo(QUERY)] }] }))
    expect(screen.getByText('「露营」在涨：最近 12 个月比前 12 个月 +50%')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  test('用 Chrome 查的时候可以停止;Chrome 里也没查到就说明原因', async () => {
    source.timeline.mockRejectedValue(new Error('Google 趋势：查得太频繁，隔一会儿再试'))
    openDetail()
    await userEvent.click(await screen.findByRole('button', { name: '用 Chrome 查' }))
    await userEvent.click(screen.getByRole('button', { name: '停止' }))
    expect(cancelled).toEqual([started[0].runId])
    act(() => useTrends.getState().handleDone({ runId: started[0].runId, at: 1, outcome: 'error', error: { summary: '命令执行失败', detail: 'COMMAND_EXEC: Google 趋势：要先在 Chrome 里登录 Google，登录后重试' } }))
    expect(screen.getByRole('alert')).toHaveTextContent('Google 趋势：要先在 Chrome 里登录 Google，登录后重试')
    await userEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(started).toHaveLength(2)
  })

  test('演示数据在页脚写明', async () => {
    openDetail()
    act(() => useCharts.setState({ demo: true }))
    expect(await screen.findByText('演示数据')).toBeInTheDocument()
    expect(screen.queryByText(/数据来自 Google 趋势/)).not.toBeInTheDocument()
  })
})
