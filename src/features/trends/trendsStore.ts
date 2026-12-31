import { create } from 'zustand'
import type { DoneEvent, HostBridge, OutputEvent } from '../../host/types'
import { useCharts } from './chartsStore'
import {
  TRENDS_COMMAND, TRENDS_PROGRESS, parseHotWords, parseQuery, parseTrendsResult, sameQuery, trendsArgv, trendsErrorText, trendsRunId,
  type TrendsQuery,
} from './trendsProtocol'
import { ALL_CATEGORIES, type LoadTrending, type TrendingWord } from './trending'
import type { TrendsTime } from './trendsTime'

/** 「最近」留几次查询 */
export const RECENT_LIMIT = 10
/** 「时下流行」的榜这么久以内不重取 */
export const TRENDING_FRESH_MS = 10 * 60 * 1000
const STORAGE_KEY = 'zhuazhua:trends:v1'
const UNREADABLE = 'Google 趋势：返回的数据看不懂，需要更新爪爪'

export type TrendsTab = 'search' | 'overview'
/** 看热词时选的地区、时间和分类 */
export type HomeChoice = { geo: string; time: TrendsTime; category: number }
export type TrendingEntry = { at: number; words: TrendingWord[] }
export type TrendsFailure = { text: string; detail?: string; query: TrendsQuery }

/** 桌面壳把 Chrome 里的查询窗口切到前面、查完再切回爪爪;浏览器里的开发预览没有。 */
export type TrendsQueryWindow = { raise: () => Promise<boolean>; restore: () => Promise<void> }

type TrendsState = {
  host: HostBridge | null
  loadTrending: LoadTrending | null
  queryWindow: TrendsQueryWindow | null
  tab: TrendsTab
  /** 一层层点开的详情,最后一个是正在看的;空的就是在看 tab 那一页 */
  trail: TrendsQuery[]
  /** 最近看过的详情,新的在前 */
  recent: TrendsQuery[]
  /**
   * 正在用 Chrome 查的;同一时间只跑一条。windowHidden:Chrome 里的查询窗口被挡住了,页面不取数据。
   * raised:这次已经替用户把它切到前面过(只切一次,用户又切走就只留提示)
   */
  running: { runId: string; query: TrendsQuery; startedAt: number; windowHidden?: boolean; raised?: boolean } | null
  failure: TrendsFailure | null
  home: HomeChoice
  /** 取过的「时下流行」榜,按 trendingKey */
  trending: Record<string, TrendingEntry>
  /** 正在取的「时下流行」榜 */
  trendingLoading: string | null
  trendingFailure: { key: string; text: string } | null
  bindHost: (host: HostBridge, loadTrending?: LoadTrending) => void
  bindQueryWindow: (queryWindow: TrendsQueryWindow) => void
  /** 切到一页,关掉点开的详情 */
  showTab: (tab: TrendsTab) => void
  open: (query: TrendsQuery) => void
  /** 正在看的详情换一个条件 */
  change: (patch: Partial<TrendsQuery>) => void
  back: () => void
  /** 用 Chrome 查,查到的存进 chartsStore */
  run: (query: TrendsQuery) => void
  stop: () => void
  setHome: (patch: Partial<HomeChoice>) => void
  /** 取「时下流行」榜;刚取过的不重取,除非 force */
  refreshTrending: (geo: string, hours: number, force?: boolean) => Promise<void>
  /** 命令在 stderr 上报的进度 */
  handleOutput: (event: OutputEvent) => void
  handleDone: (event: DoneEvent) => void
}

const DEFAULT_HOME: HomeChoice = { geo: 'US', time: 'now 7-d', category: ALL_CATEGORIES }

export const trendingKey = (geo: string, hours: number) => `${geo}:${hours}`

type Saved = Pick<TrendsState, 'recent' | 'home'>

function readSaved(): Saved {
  let stored: { recent?: unknown; home?: Partial<HomeChoice> } | null = null
  try {
    stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
  } catch {
    // 存的内容坏了就当没有
  }
  const recent = (Array.isArray(stored?.recent) ? stored.recent : []).flatMap((item: { result?: unknown } | null) => {
    // 以前存的是整份结果,条件在 result 里
    const query = parseQuery(item?.result ?? item)
    return query ? [query] : []
  })
  return { recent, home: { ...DEFAULT_HOME, ...stored?.home } }
}

function save({ recent, home }: Saved) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ recent, home }))
  } catch (error) {
    console.warn('[trends] saving failed', error)
  }
}

function startFailure(error: unknown): { text: string; detail?: string } {
  if (error && typeof error === 'object' && 'summary' in error && typeof error.summary === 'string') {
    const detail = 'detail' in error && typeof error.detail === 'string' ? error.detail : undefined
    return { text: error.summary, detail }
  }
  return { text: error instanceof Error && error.message ? error.message : '没能开始查询' }
}

function initialState() {
  return {
    ...readSaved(), tab: 'search' as TrendsTab, trail: [], running: null, failure: null,
    trending: {}, trendingLoading: null, trendingFailure: null,
  }
}

export const useTrends = create<TrendsState>((set, get) => ({
  host: null,
  loadTrending: null,
  queryWindow: null,
  ...initialState(),
  bindHost: (host, loadTrending) => set({ host, loadTrending: loadTrending ?? null }),
  bindQueryWindow: (queryWindow) => set({ queryWindow }),

  showTab: (tab) => set({ tab, trail: [], failure: null }),

  open: (query) => {
    const recent = [query, ...get().recent.filter((item) => !sameQuery(item, query))].slice(0, RECENT_LIMIT)
    set({ trail: [...get().trail, query], recent, failure: null })
    save(get())
  },

  change: (patch) => {
    const { trail } = get()
    set({ trail: [...trail.slice(0, -1), { ...trail[trail.length - 1], ...patch }], failure: null })
  },

  back: () => set({ trail: get().trail.slice(0, -1), failure: null }),

  run: (query) => {
    const { host, running } = get()
    if (!host || running) return
    const runId = trendsRunId(crypto.randomUUID())
    set({ running: { runId, query, startedAt: Date.now() }, failure: null })
    host.startCommand({ runId, commandKey: TRENDS_COMMAND, argv: trendsArgv(query) }).catch((error: unknown) => {
      if (get().running?.runId !== runId) return
      set({ running: null, failure: { ...startFailure(error), query } })
    })
  },

  stop: () => {
    const { host, running } = get()
    if (!host || !running) return
    host.cancelCommand(running.runId).catch(() => {
      if (get().running?.runId === running.runId) set({ running: null })
    })
  },

  setHome: (patch) => {
    set({ home: { ...get().home, ...patch }, failure: null })
    save(get())
  },

  refreshTrending: async (geo, hours, force = false) => {
    const { loadTrending, trending } = get()
    const key = trendingKey(geo, hours)
    if (!loadTrending || get().trendingLoading === key) return
    if (!force && trending[key] && Date.now() - trending[key].at < TRENDING_FRESH_MS) return
    set({ trendingLoading: key, trendingFailure: null })
    // 取的时候用户可能又换了地区或时间:结果照存,「正在取」和报错只归最后一次
    try {
      const words = await loadTrending(geo, hours)
      set((state) => ({ trending: { ...state.trending, [key]: { at: Date.now(), words } } }))
    } catch (error) {
      if (get().trendingLoading === key) set({ trendingFailure: { key, text: startFailure(error).text } })
    }
    if (get().trendingLoading === key) set({ trendingLoading: null })
  },

  handleOutput: (event) => {
    const { running } = get()
    if (!running || event.runId !== running.runId || event.stream !== 'stderr') return
    if (event.text.includes(TRENDS_PROGRESS.hidden)) {
      const { queryWindow } = get()
      const raise = queryWindow !== null && !running.raised
      set({ running: { ...running, windowHidden: true, raised: running.raised || raise } })
      if (raise) queryWindow.raise().catch((error: unknown) => console.warn('[trends] raising the query window failed', error))
    } else if (event.text.includes(TRENDS_PROGRESS.visible)) set({ running: { ...running, windowHidden: false } })
  },

  handleDone: (event) => {
    const { running } = get()
    if (!running || event.runId !== running.runId) return
    if (running.raised) get().queryWindow?.restore().catch((error: unknown) => console.warn('[trends] returning to 爪爪 failed', error))
    if (event.outcome === 'cancelled') {
      set({ running: null })
      return
    }
    if (event.outcome === 'error') {
      const text = trendsErrorText(event.error)
      // 那一行本来就取自原文时,原文不再放进 ⓘ
      const detail = event.error?.detail?.includes(text) ? undefined : event.error?.detail
      set({ running: null, failure: { text, detail, query: running.query } })
      return
    }
    const words = running.query.keywords.length ? null : parseHotWords(event.result)
    const result = words ? { timeline: [], regions: [], related: [words] } : parseTrendsResult(event.result)
    if (!result) {
      set({ running: null, failure: { text: UNREADABLE, query: running.query } })
      return
    }
    set({ running: null, failure: null })
    useCharts.getState().put(running.query, result)
  },
}))

/** 测试用:按 localStorage 重新读一遍,清掉运行状态。 */
export function resetTrendsForTests(): void {
  useTrends.setState({ host: null, loadTrending: null, queryWindow: null, ...initialState() })
}
