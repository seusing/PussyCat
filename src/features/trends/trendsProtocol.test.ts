import {
  isTrendsRunId, parseHotWords, parseKeywords, parseQuery, parseTrendsResult, queryLabel, sameQuery, trendsArgv, trendsErrorText, trendsRunId,
  type TrendsQuery,
} from './trendsProtocol'

// 形状同命令给出的那一行(命令对真实响应的结果由 opencli-overrides/google-trends/explore.test.js 交给 parseTrendsResult 验)
const ROW = {
  keywords: ['露营'], geo: '', time: 'today 5-y', property: 'web',
  timeline: [
    { time: 1793491200, end: 1796083200, values: [16] },
    { time: 1796083200, end: 1798761600, values: [12], partial: true },
  ],
  regions: [{ code: 'CN', name: '中国', values: [100] }, { code: 'MY', name: '马来西亚', values: [21] }],
  related: [{ keyword: '露营', top: [{ query: '露营地', value: 100, change: 30 }], rising: [{ query: '一起露营吧', value: 8, change: 5000 }] }],
}

const QUERY: TrendsQuery = { keywords: ['露营'], geo: '', time: 'today 5-y', property: 'web' }

describe('关键词和参数', () => {
  it('切词:中英文逗号和顿号都算,去掉空的和重复的,词里连续的空白合成一个;不截断', () => {
    expect(parseKeywords(' 露营，徒步, 露营、 ,飞盘 ')).toEqual(['露营', '徒步', '飞盘'])
    expect(parseKeywords('camping   tent')).toEqual(['camping tent'])
    expect(parseKeywords('a,b,c,d,e,f')).toHaveLength(6)
    expect(parseKeywords(' ，、 ')).toEqual([])
  })

  it('argv 里不带默认值;关键词用英文逗号连成一个位置参数', () => {
    expect(trendsArgv(QUERY)).toEqual(['google-trends', 'explore', '露营', '-f', 'json'])
    expect(trendsArgv({ keywords: ['露营', '徒步'], geo: 'JP', time: 'today 12-m', property: 'youtube' })).toEqual([
      'google-trends', 'explore', '露营,徒步', '--geo', 'JP', '--time', 'today 12-m', '--property', 'youtube', '-f', 'json',
    ])
  })

  it('没有关键词是查热词,不带位置参数;今年和去年换成日期', () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 24, 12) })
    expect(trendsArgv({ ...QUERY, keywords: [], geo: 'US', time: 'this-year' }))
      .toEqual(['google-trends', 'explore', '--geo', 'US', '--time', '2026-01-01 2026-12-24', '-f', 'json'])
    expect(trendsArgv({ ...QUERY, time: 'last-year' })).toEqual(['google-trends', 'explore', '露营', '--time', '2025-01-01 2025-12-31', '-f', 'json'])
    vi.useRealTimers()
  })

  it('run id 带 trends: 前缀,别的运行不认', () => {
    expect(isTrendsRunId(trendsRunId('abc'))).toBe(true)
    expect(isTrendsRunId('login-check:xiaohongshu:1')).toBe(false)
  })

  it('「最近」标签只写出和现在选着的不一样的地区、时间,以及网页搜索以外的类型', () => {
    const query: TrendsQuery = { keywords: ['露营', '徒步'], geo: 'JP', time: 'today 12-m', property: 'youtube' }
    expect(queryLabel(QUERY, { geo: '', time: 'today 5-y' })).toBe('露营')
    expect(queryLabel(QUERY, { geo: 'US', time: 'today 5-y' })).toBe('露营 · 全球')
    expect(queryLabel(query, { geo: 'JP', time: 'now 7-d' })).toBe('露营、徒步 · 过去 12 个月 · YouTube 搜索')
  })

  it('存过的一次查询:条件齐全才认,今年和去年也认', () => {
    expect(parseQuery({ ...QUERY, id: 'a', time: 'this-year' })).toEqual({ ...QUERY, time: 'this-year' })
    for (const broken of [null, 'x', { ...QUERY, keywords: [] }, { ...QUERY, geo: 1 }, { ...QUERY, time: 'today 7-d' }, { ...QUERY, property: 'maps' }]) {
      expect(parseQuery(broken)).toBeNull()
    }
  })

  it('关键词、地区、时间、类型都相同才算同一查询,关键词顺序也算', () => {
    expect(sameQuery(QUERY, { ...QUERY })).toBe(true)
    expect(sameQuery(QUERY, { ...QUERY, geo: 'US' })).toBe(false)
    expect(sameQuery({ ...QUERY, keywords: ['a', 'b'] }, { ...QUERY, keywords: ['b', 'a'] })).toBe(false)
  })
})

describe('parseHotWords', () => {
  const words = [{ query: 'weather', value: 100, change: 10 }]
  it('取出上升和热门两栏;一个词都没有就不认', () => {
    const row = { ...ROW, keywords: [], timeline: [], regions: [], related: [{ keyword: '', top: words, rising: [] }] }
    expect(parseHotWords([row])).toEqual({ keyword: '', rising: [], top: words })
    expect(parseHotWords([{ ...row, related: [{ keyword: '', top: [], rising: [] }] }])).toBeNull()
    expect(parseHotWords([])).toBeNull()
  })
})

describe('parseTrendsResult', () => {
  it('短时间和自定义日期也认', () => {
    expect(parseTrendsResult([{ ...ROW, time: 'now 1-H' }])?.time).toBe('now 1-H')
    expect(parseTrendsResult([{ ...ROW, time: '2026-11-01 2026-11-30' }])?.time).toBe('2026-11-01 2026-11-30')
    expect(parseTrendsResult([{ ...ROW, time: 'this-year' }])).toBeNull()
  })

  it('认得命令给出的一行:最后一段带 partial,地区和相关搜索照原样', () => {
    const result = parseTrendsResult([{ ...ROW, url: 'https://trends.google.com/explore' }])
    expect(result).toEqual(ROW)
    expect(result?.timeline.at(-1)).toMatchObject({ values: [12], partial: true })
  })

  it('关键词、时间、类型或走势不对就整个不认', () => {
    const row = ROW
    expect(parseTrendsResult(undefined)).toBeNull()
    expect(parseTrendsResult([])).toBeNull()
    expect(parseTrendsResult([{ ...row, keywords: [] }])).toBeNull()
    expect(parseTrendsResult([{ ...row, keywords: ['a', 'b', 'c', 'd', 'e', 'f'] }])).toBeNull()
    expect(parseTrendsResult([{ ...row, time: 'today 7-d' }])).toBeNull()
    expect(parseTrendsResult([{ ...row, property: 'maps' }])).toBeNull()
    expect(parseTrendsResult([{ ...row, timeline: [] }])).toBeNull()
    expect(parseTrendsResult([{ ...row, timeline: [{ time: 1, end: 2, values: [1, 2] }] }])).toBeNull()
  })

  it('地区和相关搜索里坏掉的条目跳过,其余照用', () => {
    const row = ROW
    const result = parseTrendsResult([{
      ...row,
      regions: [{ code: 'US', name: '美国', values: [100] }, { code: 'JP', name: '日本', values: ['x'] }, null],
      related: [{ keyword: '露营', top: [{ query: '露营地', value: 100, change: 30 }, { query: '' }], rising: 'x' }, { top: [] }],
    }])
    expect(result?.regions).toEqual([{ code: 'US', name: '美国', values: [100] }])
    expect(result?.related).toEqual([{ keyword: '露营', top: [{ query: '露营地', value: 100, change: 30 }], rising: [] }])
  })
})

describe('trendsErrorText', () => {
  it('优先用命令自己写的说明:OpenCLI 2.0 的 stdout 信封和 1.8.8 的 stderr 信封都认', () => {
    expect(trendsErrorText({
      summary: '命令执行失败',
      detail: 'Command failed\nCOMMAND_EXEC: Google 趋势：查得太频繁，Google 暂时不给数据，隔一小时以上再试',
    })).toBe('Google 趋势：查得太频繁，Google 暂时不给数据，隔一小时以上再试')
    expect(trendsErrorText({
      summary: '命令执行失败',
      detail: "error:\n  code: COMMAND_EXEC\n  message: 'Google 趋势：页面没有给出数据，可能改版了，需要更新爪爪'\n",
    })).toBe('Google 趋势：页面没有给出数据，可能改版了，需要更新爪爪')
    expect(trendsErrorText({
      summary: '网站要求验证：在 Chrome 里打开该网站完成验证后重试',
      detail: 'SECURITY_BLOCK: Google 要求人机验证：在 Chrome 里打开 trends.google.com 完成验证后重试',
    })).toBe('Google 要求人机验证：在 Chrome 里打开 trends.google.com 完成验证后重试')
    expect(trendsErrorText({
      summary: '需要先登录 trends.google.com：在 Chrome 里登录后重试',
      detail: 'Command failed\nAUTH_REQUIRED: Google 趋势：要先在 Chrome 里登录 Google，登录后重试\nPlease open Chrome or Chromium and log in to https://trends.google.com',
    })).toBe('Google 趋势：要先在 Chrome 里登录 Google，登录后重试')
  })

  it('没有命令自己的说明时用宿主的 summary,什么都没有写「查询失败」', () => {
    expect(trendsErrorText({
      summary: '打不开 trends.google.com：检查网络或代理后重试',
      detail: 'COMMAND_EXEC: 打不开 Google 趋势（trends.google.com）：检查网络或代理后重试',
    })).toBe('打不开 trends.google.com：检查网络或代理后重试')
    expect(trendsErrorText({ summary: '执行超时：网络较慢或页面卡住，稍后重试' })).toBe('执行超时：网络较慢或页面卡住，稍后重试')
    expect(trendsErrorText(undefined)).toBe('查询失败')
  })
})
