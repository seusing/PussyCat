import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { HostBridge, RunRequest } from '../../host/types'
import { useAppStore } from '../../store/appStore'
import { TrendsPanel } from './TrendsPanel'
import type { TrendsResult } from './trendsProtocol'
import type { LoadTrending } from './trending'
import { dayOf } from './trendsTime'
import { resetTrendsForTests, useTrends, type TrendsEntry } from './trendsStore'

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
  LineSeries: 'LineSeries',
  ColorType: { Solid: 'solid' },
  CrosshairMode: { Normal: 0 },
  LineStyle: { Solid: 0 },
}))

const month = (year: number, index: number) => ({ time: Date.UTC(year, index, 1) / 1000, end: Date.UTC(year, index + 1, 1) / 1000 })

function camping(patch: Partial<TrendsResult> = {}): TrendsResult {
  return {
    keywords: ['露营'], geo: '', time: 'today 5-y', property: 'web',
    url: 'https://trends.google.com/explore?q=%E9%9C%B2%E8%90%A5&date=today%205-y&hl=zh-CN',
    timeline: [
      ...Array.from({ length: 24 }, (_, index) => ({ ...month(2024, index), values: [index < 12 ? 20 : 30] })),
      { ...month(2026, 0), values: [8], partial: true },
    ],
    regions: [{ code: 'CN', name: '中国', values: [100] }, { code: 'MY', name: '马来西亚', values: [21] }],
    related: [{
      keyword: '露营',
      top: [{ query: '露营地', value: 100, change: 30 }],
      rising: [{ query: '一起露营吧', value: 8, change: 5000 }, { query: '露营灯', value: 12, change: 450 }],
    }],
    ...patch,
  }
}

function fakeHost(loadTrending?: LoadTrending) {
  const started: RunRequest[] = []
  const cancelled: string[] = []
  const host: HostBridge = {
    startCommand: vi.fn(async (request: RunRequest) => {
      started.push(request)
      return { runId: request.runId }
    }),
    cancelCommand: vi.fn(async (runId: string) => { cancelled.push(runId) }),
    onOutput: () => () => {},
    onDone: () => () => {},
  }
  useTrends.getState().bindHost(host, loadTrending)
  return { started, cancelled }
}

const entry = (id: string, result: TrendsResult): TrendsEntry => ({ id, at: Date.UTC(2026, 11, 9, 6, 3), result })
const seed = (...entries: TrendsEntry[]) => useTrends.setState({ recent: entries, shownId: entries[0]?.id ?? null })

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  resetTrendsForTests()
  useAppStore.setState({ activeModule: 'trends' })
})

const homeCard = () => screen.getByRole('region', { name: '热词' })
const choose = async (label: string, option: string) => {
  await userEvent.click(screen.getByRole('combobox', { name: label }))
  await userEvent.click(screen.getByRole('option', { name: option }))
}

test('首页:美国过去 7 天突然火起来的词,搜得多的在前;换分类就筛,点一个词就查它', async () => {
  const now = Date.now() / 1000
  const load = vi.fn(async () => [
    { term: 'navidad', start: now - 7200, volume: 100_000, growth: 1000, categories: [11] },
    { term: 'lakers', start: now - 3 * 86_400, volume: 2_000_000, growth: 400, categories: [17] },
  ])
  const { started } = fakeHost(load)
  render(<TrendsPanel />)
  expect(load).toHaveBeenCalledWith('US', 168)
  expect(await within(homeCard()).findByRole('button', { name: /^1 lakers 200万\+ \+400% / })).toBeInTheDocument()
  expect(within(homeCard()).getByRole('button', { name: '2 navidad 10万+ +1,000% 2 小时前' })).toBeInTheDocument()
  expect(within(homeCard()).getByRole('link', { name: '在 Google 趋势里打开 ↗' })).toHaveAttribute('href', 'https://trends.google.com/trending?geo=US&hours=168&hl=zh-CN')

  await choose('热词分类', '体育')
  expect(within(homeCard()).queryByText('navidad')).not.toBeInTheDocument()
  await userEvent.click(within(homeCard()).getByRole('button', { name: /lakers/ }))
  expect(started[0].argv).toEqual(['google-trends', 'explore', 'lakers', '--geo', 'US', '--time', 'now 7-d', '-f', 'json'])
  expect(screen.getByLabelText('关键词')).toHaveValue('lakers')
})

test('首页取不到榜:说明原因,点重试再取', async () => {
  const load = vi.fn().mockRejectedValueOnce(new Error('连不上 Google 趋势，检查网络或代理后重试')).mockResolvedValue([])
  fakeHost(load)
  render(<TrendsPanel />)
  expect(await screen.findByRole('alert')).toHaveTextContent('连不上 Google 趋势，检查网络或代理后重试')
  await userEvent.click(screen.getByRole('button', { name: '重试' }))
  expect(await screen.findByText('这段时间没有热词')).toBeInTheDocument()
})

test('首页选更长的时间:点「查询」才开 Chrome,查完列出上升和热门;点一个词用同样的地区和时间查', async () => {
  const { started } = fakeHost(async () => [])
  render(<TrendsPanel />)
  await choose('热词时间', '过去 30 天')
  expect(started).toHaveLength(0)
  expect(screen.queryByRole('combobox', { name: '热词分类' })).not.toBeInTheDocument()
  await userEvent.click(within(screen.getByRole('status', { name: '过去 30 天的热词要打开 Chrome 查' })).getByRole('button', { name: '查询' }))
  expect(started[0].argv).toEqual(['google-trends', 'explore', '--geo', 'US', '--time', 'today 1-m', '-f', 'json'])
  act(() => useTrends.getState().handleDone({
    runId: started[0].runId, at: Date.UTC(2026, 11, 24), outcome: 'success',
    result: [{ url: 'https://trends.google.com/explore', related: [{ keyword: '', top: [{ query: 'weather', value: 100, change: 10 }], rising: [{ query: 'michael caine', value: 2, change: 2050 }] }] }],
  }))
  expect(within(homeCard()).getByRole('button', { name: 'weather 100' })).toBeInTheDocument()
  await userEvent.click(within(homeCard()).getByRole('button', { name: 'michael caine +2,050%' }))
  expect(started[1].argv).toEqual(['google-trends', 'explore', 'michael caine', '--geo', 'US', '--time', 'today 1-m', '-f', 'json'])
})

test('首页自定义日期:最近几天的从 7 天的榜里按开始时间筛;换成全球就说没有', async () => {
  const today = new Date()
  const noon = (daysAgo: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - daysAgo, 12).getTime() / 1000
  const word = (term: string, daysAgo: number) => ({ term, start: noon(daysAgo), volume: 1000, growth: 100, categories: [4] })
  const load = vi.fn(async () => [word('三天前', 3), word('两天前', 2), word('五天前', 5)])
  fakeHost(load)
  useTrends.getState().setHome({ time: `${dayOf(new Date(noon(3) * 1000))} ${dayOf(new Date(noon(2) * 1000))}` })
  render(<TrendsPanel />)
  expect(await within(homeCard()).findByText('两天前')).toBeInTheDocument()
  expect(within(homeCard()).getByText('三天前')).toBeInTheDocument()
  expect(within(homeCard()).queryByText('五天前')).not.toBeInTheDocument()
  expect(load).toHaveBeenCalledWith('US', 168)

  await choose('热词地区', '全球')
  expect(homeCard()).toHaveTextContent('这个地区没有最近几天的热词，换成过去 7 天或更早的时间')
})

test('首页换成没有短时间榜的地区:过去 24 小时改成过去 7 天', async () => {
  fakeHost(async () => [])
  useTrends.getState().setHome({ time: 'now 1-d' })
  render(<TrendsPanel />)
  await choose('热词地区', '全球')
  expect(useTrends.getState().home).toMatchObject({ geo: '', time: 'now 7-d' })
  expect(screen.getByRole('status', { name: '过去 7 天的热词要打开 Chrome 查' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('combobox', { name: '热词时间' }))
  expect(screen.queryByRole('option', { name: '过去 24 小时' })).not.toBeInTheDocument()
})

test('看过结果后点「热词」回首页', async () => {
  fakeHost(async () => [])
  seed(entry('a', camping()))
  render(<TrendsPanel />)
  expect(screen.queryByRole('region', { name: '热词' })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: '热词' }))
  expect(homeCard()).toBeInTheDocument()
  expect(screen.queryByRole('list', { name: '结论' })).not.toBeInTheDocument()
})

test('查关键词选自定义日期:旁边选起止日期,结束日不会早于起始日', async () => {
  const { started } = fakeHost()
  render(<TrendsPanel />)
  await choose('时间范围', '自定义')
  fireEvent.change(screen.getByLabelText('开始日期'), { target: { value: '2025-11-01' } })
  fireEvent.change(screen.getByLabelText('结束日期'), { target: { value: '2025-10-20' } })
  await userEvent.type(screen.getByLabelText('关键词'), '露营{Enter}')
  expect(started[0].argv).toEqual(['google-trends', 'explore', '露营', '--time', '2025-10-20 2025-10-20', '-f', 'json'])
})

test('回车就查;多个词用逗号隔开,超过 5 个先提示不查', async () => {
  const { started } = fakeHost()
  render(<TrendsPanel />)
  const input = screen.getByLabelText('关键词')
  await userEvent.type(input, '露营，徒步,飞盘,钓鱼,滑雪,冲浪{Enter}')
  expect(screen.getByRole('alert')).toHaveTextContent('最多比较 5 个词')
  expect(started).toHaveLength(0)
  await userEvent.clear(input)
  await userEvent.type(input, '露营，徒步{Enter}')
  expect(started[0].argv).toEqual(['google-trends', 'explore', '露营,徒步', '-f', 'json'])
})

test('查询中:按钮变「停止」,说明正在 Chrome 里打开;点停止取消这条运行', async () => {
  const { started, cancelled } = fakeHost()
  render(<TrendsPanel />)
  await userEvent.type(screen.getByLabelText('关键词'), '露营{Enter}')
  expect(screen.getByRole('status')).toHaveTextContent('正在 Chrome 里打开 Google 趋势…')
  await userEvent.click(screen.getByRole('button', { name: '停止' }))
  expect(cancelled).toEqual([started[0].runId])
})

test('查询窗口被挡住:提示把任务栏里的 Chrome 切到最前面', async () => {
  const { started } = fakeHost()
  render(<TrendsPanel />)
  await userEvent.type(screen.getByLabelText('关键词'), '露营{Enter}')
  act(() => useTrends.getState().handleOutput({ runId: started[0].runId, seq: 1, at: 1, stream: 'stderr', text: 'google-trends: window-hidden' }))
  expect(screen.getByRole('status')).toHaveTextContent('Chrome 里的查询窗口被挡住了：点一下任务栏里的 Chrome，把它切到最前面')
})

test('结果:结论、热度曲线、地区和相关搜索;页脚写数据来源和查询时间', () => {
  fakeHost()
  seed(entry('a', camping()))
  render(<TrendsPanel />)
  const insights = screen.getByRole('list', { name: '结论' })
  expect(insights).toHaveTextContent('「露营」在涨：最近 12 个月比前 12 个月 +50%')
  expect(insights).toHaveTextContent('搜得最多的地区：中国、马来西亚')
  expect(insights).toHaveTextContent('「露营」上升最快的相关搜索：一起露营吧（暴增）、露营灯（+450%）')
  expect(chartLib.addSeries).toHaveBeenCalledTimes(1)
  expect(chartLib.setData.mock.calls[0][0]).toHaveLength(25)
  const regions = screen.getByRole('region', { name: '地区' })
  expect(within(regions).getByText('中国')).toBeInTheDocument()
  expect(within(regions).getByText('21')).toBeInTheDocument()
  const related = screen.getByRole('region', { name: '相关搜索' })
  expect(within(related).getByRole('button', { name: '一起露营吧 暴增' })).toBeInTheDocument()
  expect(screen.getByText(/数据来自 Google 趋势 · 12月9日/)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: '在 Google 趋势里打开 ↗' })).toHaveAttribute('href', camping().url)
})

test('点一条相关搜索:用它查,地区、时间和类型不变', async () => {
  const { started } = fakeHost()
  seed(entry('a', camping({ geo: 'JP', time: 'today 12-m', timeline: camping().timeline })))
  render(<TrendsPanel />)
  await userEvent.click(within(screen.getByRole('region', { name: '相关搜索' })).getByRole('button', { name: '露营灯 +450%' }))
  expect(started[0].argv).toEqual(['google-trends', 'explore', '露营灯', '--geo', 'JP', '--time', 'today 12-m', '-f', 'json'])
  expect(screen.getByLabelText('关键词')).toHaveValue('露营灯')
})

test('点「最近」里的标签:直接显示存着的结果,不重新查,输入框换成那次的条件', async () => {
  const { started } = fakeHost()
  seed(entry('b', camping({ keywords: ['徒步'], related: [], regions: [] })), entry('a', camping()))
  render(<TrendsPanel />)
  const recent = screen.getByRole('group', { name: '最近' })
  expect(within(recent).getByRole('button', { name: '徒步' })).toHaveAttribute('aria-pressed', 'true')
  await userEvent.click(within(recent).getByRole('button', { name: '露营' }))
  expect(within(recent).getByRole('button', { name: '露营' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('list', { name: '结论' })).toHaveTextContent('搜得最多的地区：中国、马来西亚')
  expect(screen.getByLabelText('关键词')).toHaveValue('露营')
  expect(started).toHaveLength(0)
})

test('比较多个词:图例按词标颜色,地区按各词所占比例分段', () => {
  fakeHost()
  const timeline = camping().timeline.map((point) => ({ ...point, values: [point.values[0], 10] }))
  seed(entry('a', camping({
    keywords: ['露营', '徒步'], timeline, related: [],
    regions: [{ code: 'JP-13', name: '东京都', values: [42, 58] }, { code: 'JP-12', name: '千叶县', values: [100, 0] }],
  })))
  render(<TrendsPanel />)
  expect(within(screen.getByRole('list', { name: '图例' })).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['露营', '徒步'])
  expect(chartLib.addSeries).toHaveBeenCalledTimes(2)
  const tokyo = screen.getByText('东京都').closest('li') as HTMLElement
  expect(within(tokyo).getByTitle('露营 42% · 徒步 58%')).toHaveTextContent('42%58%')
  expect(screen.getByRole('list', { name: '结论' })).toHaveTextContent('搜索量：「露营」大约是「徒步」的 2.5 倍')
  expect(screen.getByRole('region', { name: '相关搜索' })).toHaveTextContent('搜的人太少，没有相关搜索')
})

test('表格:新的在上,没统计完的点标出来', async () => {
  fakeHost()
  seed(entry('a', camping()))
  render(<TrendsPanel />)
  await userEvent.click(screen.getByRole('button', { name: '表格' }))
  const rows = within(screen.getByRole('table')).getAllByRole('row')
  expect(rows[1]).toHaveTextContent('2026年1月（还没统计完）8')
  expect(rows[2]).toHaveTextContent('2025年12月30')
})

test('报错:一行字加「重试」,重试用同样的条件再查', async () => {
  const { started } = fakeHost()
  useTrends.setState({ failure: { text: 'Google 趋势：查得太频繁，Google 暂时不给数据，隔一小时以上再试', query: { keywords: ['露营'], geo: 'US', time: 'today 5-y', property: 'web' } } })
  render(<TrendsPanel />)
  expect(screen.getByRole('alert')).toHaveTextContent('Google 趋势：查得太频繁，Google 暂时不给数据，隔一小时以上再试')
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  expect(started[0].argv).toEqual(['google-trends', 'explore', '露营', '--geo', 'US', '-f', 'json'])
})

test('演示数据在页脚写明', () => {
  fakeHost()
  seed(entry('a', camping({ demo: true })))
  render(<TrendsPanel />)
  expect(screen.getByText('演示数据')).toBeInTheDocument()
  expect(screen.queryByText(/数据来自 Google 趋势/)).not.toBeInTheDocument()
})
