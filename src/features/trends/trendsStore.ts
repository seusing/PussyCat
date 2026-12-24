import { create } from 'zustand'
import type { DoneEvent, HostBridge, OutputEvent } from '../../host/types'
import {
  TRENDS_COMMAND, TRENDS_PROGRESS, parseHotWords, parseTrendsResult, sameQuery, trendsArgv, trendsErrorText, trendsRunId,
  type HotWords, type TrendsQuery, type TrendsResult,
} from './trendsProtocol'
import { ALL_CATEGORIES, type LoadTrending, type TrendingWord } from './trending'
import type { TrendsTime } from './trendsTime'

/** 「最近」留几次查询 */
export const RECENT_LIMIT = 10
/** 探索页的热词榜留几份:每查一份都要开一次 Chrome,看过的不用重查 */
export const HOT_LIMIT = 12
/** 「时下流行」的榜这么久以内不重取 */
export const TRENDING_FRESH_MS = 10 * 60 * 1000
const STORAGE_KEY = 'zhuazhua:trends:v1'
const UNREADABLE = 'Google 趋势：返回的数据看不懂，需要更新爪爪'

/** 一次查完的结果;id 是那次运行的 run id。 */
export type TrendsEntry = { id: string; at: number; result: TrendsResult }
/** 首页选的地区、时间和分类 */
export type HomeChoice = { geo: string; time: TrendsTime; category: number }
/** 一份探索页热词榜;geo 和 time 是查的时候首页选的 */
export type HotEntry = HotWords & { at: number; geo: string; time: TrendsTime }
export type TrendingEntry = { at: number; words: TrendingWord[] }
export type TrendsFailure = { text: string; detail?: string; query: TrendsQuery }

/** 桌面壳把 Chrome 里的查询窗口切到前面、查完再切回爪爪;浏览器里的开发预览没有。 */
export type TrendsQueryWindow = { raise: () => Promise<boolean>; restore: () => Promise<void> }

type TrendsState = {
  host: HostBridge | null
  loadTrending: LoadTrending | null
  queryWindow: TrendsQueryWindow | null
  /** 最近的查询,新的在前 */
  recent: TrendsEntry[]
  /** 正在看的那次;null 是首页(热词) */
  shownId: string | null
  /**
   * 正在跑的查询;同一时间只跑一条。windowHidden:Chrome 里的查询窗口被挡住了,页面不取数据。
   * raised:这次已经替用户把它切到前面过(只切一次,用户又切走就只留提示)
   */
  running: { runId: string; query: TrendsQuery; startedAt: number; windowHidden?: boolean; raised?: boolean } | null
  failure: TrendsFailure | null
  home: HomeChoice
  /** 查过的探索页热词榜,新的在前 */
  hot: HotEntry[]
  /** 取过的「时下流行」榜,按 trendingKey */
  trending: Record<string, TrendingEntry>
  /** 正在取的「时下流行」榜 */
  trendingLoading: string | null
  trendingFailure: { key: string; text: string } | null
  bindHost: (host: HostBridge, loadTrending?: LoadTrending) => void
  bindQueryWindow: (queryWindow: TrendsQueryWindow) => void
  run: (query: TrendsQuery) => void
  stop: () => void
  /** 显示「最近」里存着的结果,不重新查 */
  show: (id: string) => void
  showHome: () => void
  setHome: (patch: Partial<HomeChoice>) => void
  /** 取「时下流行」榜;刚取过的不重取,除非 force */
  refreshTrending: (geo: string, hours: number, force?: boolean) => Promise<void>
  /** 命令在 stderr 上报的进度 */
  handleOutput: (event: OutputEvent) => void
  handleDone: (event: DoneEvent) => void
}

const DEFAULT_HOME: HomeChoice = { geo: 'US', time: 'now 7-d', category: ALL_CATEGORIES }

export const trendingKey = (geo: string, hours: number) => `${geo}:${hours}`

type Saved = Pick<TrendsState, 'recent' | 'hot' | 'home'>

function readSaved(): Saved {
  let stored: { recent?: unknown; hot?: unknown; home?: Partial<HomeChoice> } | null = null
  try {
    stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
  } catch {
    // 存的内容坏了就当没有
  }
  const recent = (Array.isArray(stored?.recent) ? stored.recent : []).flatMap((item: unknown) => {
    const entry = item as Partial<TrendsEntry> | null
    const result = parseTrendsResult([entry?.result])
    return result && typeof entry?.id === 'string' && typeof entry.at === 'number' ? [{ id: entry.id, at: entry.at, result }] : []
  }).slice(0, RECENT_LIMIT)
  return {
    recent,
    hot: Array.isArray(stored?.hot) ? stored.hot as HotEntry[] : [],
    home: { ...DEFAULT_HOME, ...stored?.home },
  }
}

function save({ recent, hot, home }: Saved) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ recent, hot, home }))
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
  return { ...readSaved(), shownId: null, running: null, failure: null, trending: {}, trendingLoading: null, trendingFailure: null }
}

export const useTrends = create<TrendsState>((set, get) => ({
  host: null,
  loadTrending: null,
  queryWindow: null,
  ...initialState(),
  bindHost: (host, loadTrending) => set({ host, loadTrending: loadTrending ?? null }),
  bindQueryWindow: (queryWindow) => set({ queryWindow }),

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

  show: (id) => {
    if (get().recent.some((entry) => entry.id === id)) set({ shownId: id, failure: null })
  },

  showHome: () => set({ shownId: null, failure: null }),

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
    if (running.query.keywords.length === 0) {
      const words = parseHotWords(event.result)
      if (!words) {
        set({ running: null, failure: { text: UNREADABLE, query: running.query } })
        return
      }
      const { geo, time } = running.query
      const hot = [{ ...words, at: event.at, geo, time }, ...get().hot.filter((item) => item.geo !== geo || item.time !== time)].slice(0, HOT_LIMIT)
      set({ running: null, failure: null, hot })
      save(get())
      return
    }
    const result = parseTrendsResult(event.result)
    if (!result) {
      set({ running: null, failure: { text: UNREADABLE, query: running.query } })
      return
    }
    // 同样的关键词、地区、时间和类型只留最新的一次
    const entry: TrendsEntry = { id: event.runId, at: event.at, result }
    const recent = [entry, ...get().recent.filter((item) => !sameQuery(item.result, result))].slice(0, RECENT_LIMIT)
    set({ running: null, failure: null, recent, shownId: entry.id })
    save(get())
  },
}))

export const selectShown = (state: Pick<TrendsState, 'recent' | 'shownId'>): TrendsEntry | null =>
  state.recent.find((entry) => entry.id === state.shownId) ?? null

/** 测试用:按 localStorage 重新读一遍,清掉运行状态。 */
export function resetTrendsForTests(): void {
  useTrends.setState({ host: null, loadTrending: null, queryWindow: null, ...initialState() })
}
