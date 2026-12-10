import { create } from 'zustand'
import type { DoneEvent, HostBridge, OutputEvent } from '../../host/types'
import {
  TRENDS_COMMAND, TRENDS_PROGRESS, parseTrendsResult, sameQuery, trendsArgv, trendsErrorText, trendsRunId,
  type TrendsQuery, type TrendsResult,
} from './trendsProtocol'

/** 「最近」留几次查询 */
export const RECENT_LIMIT = 10
const STORAGE_KEY = 'zhuazhua:trends:v1'
const UNREADABLE = 'Google 趋势：返回的数据看不懂，需要更新爪爪'

/** 一次查完的结果;id 是那次运行的 run id。 */
export type TrendsEntry = { id: string; at: number; result: TrendsResult }
export type TrendsFailure = { text: string; detail?: string; query: TrendsQuery }

/** 桌面壳把 Chrome 里的查询窗口切到前面、查完再切回爪爪;浏览器里的开发预览没有。 */
export type TrendsQueryWindow = { raise: () => Promise<boolean>; restore: () => Promise<void> }

type TrendsState = {
  host: HostBridge | null
  queryWindow: TrendsQueryWindow | null
  /** 最近的查询,新的在前 */
  recent: TrendsEntry[]
  /** 正在看的那次;没有查过时为 null */
  shownId: string | null
  /**
   * 正在跑的查询;同一时间只跑一条。windowHidden:Chrome 里的查询窗口被挡住了,页面不取数据。
   * raised:这次已经替用户把它切到前面过(只切一次,用户又切走就只留提示)
   */
  running: { runId: string; query: TrendsQuery; startedAt: number; windowHidden?: boolean; raised?: boolean } | null
  failure: TrendsFailure | null
  bindHost: (host: HostBridge) => void
  bindQueryWindow: (queryWindow: TrendsQueryWindow) => void
  run: (query: TrendsQuery) => void
  stop: () => void
  /** 显示「最近」里存着的结果,不重新查 */
  show: (id: string) => void
  /** 命令在 stderr 上报的进度 */
  handleOutput: (event: OutputEvent) => void
  handleDone: (event: DoneEvent) => void
}

function readRecent(): TrendsEntry[] {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as { recent?: unknown } | null
    if (!Array.isArray(stored?.recent)) return []
    return stored.recent.flatMap((item: unknown) => {
      const entry = item as Partial<TrendsEntry> | null
      const result = parseTrendsResult([entry?.result])
      return result && typeof entry?.id === 'string' && typeof entry.at === 'number' ? [{ id: entry.id, at: entry.at, result }] : []
    }).slice(0, RECENT_LIMIT)
  } catch {
    return []
  }
}

function saveRecent(recent: TrendsEntry[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ recent }))
  } catch (error) {
    console.warn('[trends] saving recent queries failed', error)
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
  const recent = readRecent()
  return { recent, shownId: recent[0]?.id ?? null, running: null, failure: null }
}

export const useTrends = create<TrendsState>((set, get) => ({
  host: null,
  queryWindow: null,
  ...initialState(),
  bindHost: (host) => set({ host }),
  bindQueryWindow: (queryWindow) => set({ queryWindow }),

  run: (query) => {
    const { host, running } = get()
    if (!host || running || query.keywords.length === 0) return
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
    const result = parseTrendsResult(event.result)
    if (!result) {
      set({ running: null, failure: { text: UNREADABLE, query: running.query } })
      return
    }
    // 同样的关键词、地区、时间和类型只留最新的一次
    const entry: TrendsEntry = { id: event.runId, at: event.at, result }
    const recent = [entry, ...get().recent.filter((item) => !sameQuery(item.result, result))].slice(0, RECENT_LIMIT)
    set({ running: null, failure: null, recent, shownId: entry.id })
    saveRecent(recent)
  },
}))

export const selectShown = (state: Pick<TrendsState, 'recent' | 'shownId'>): TrendsEntry | null =>
  state.recent.find((entry) => entry.id === state.shownId) ?? null

/** 测试用:按 localStorage 重新读一遍,清掉运行状态。 */
export function resetTrendsForTests(): void {
  useTrends.setState({ host: null, queryWindow: null, ...initialState() })
}
