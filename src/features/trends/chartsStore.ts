import { useEffect } from 'react'
import { create } from 'zustand'
import type { ChartData, ChartKind, ChartSource } from './trendsCharts'
import type { TrendsQuery, TrendsResult } from './trendsProtocol'
import { dayOf, dayRange } from './trendsTime'

/** 要取的一张图表 */
export type ChartPiece = { kind: ChartKind; query: TrendsQuery }
type ChartEntry<Kind extends ChartKind = ChartKind> = { at: number; data: ChartData[Kind] }

const MINUTE = 60_000
/** 几天以内的曲线一直在长,十分钟就算旧,自定义到今天的也按这个算;更长的一天才多一个点。 */
const freshFor = ({ query: { time } }: ChartPiece) =>
  (time.startsWith('now ') || dayRange(time)?.end === dayOf(new Date()) ? 10 * MINUTE : 6 * 60 * MINUTE)

export const chartKey = ({ kind, query: { keywords, geo, time, property } }: ChartPiece) =>
  JSON.stringify([kind, keywords, geo, time, property])
const keysOf = (pieces: ChartPiece[]) => pieces.map(chartKey).join('\n')

type ChartsState = {
  source: ChartSource | null
  /** 演示模式造的数据 */
  demo: boolean
  /** 取过的图表,按 chartKey */
  charts: Record<string, ChartEntry>
  /** 正在看的那一页要用的,按先后;一次取一张 */
  wanted: ChartPiece[]
  /** 正在取的那张 */
  loading: string | null
  /** 有一张没取到,后面的先不取 */
  failure: { piece: ChartPiece; text: string } | null
  bindSource: (source: ChartSource, demo?: boolean) => void
  /** 换一批要取的;已经取过、还没放旧的不重取 */
  want: (pieces: ChartPiece[]) => void
  retry: () => void
  /** 正在看的这一页全部重取;取到之前先显示旧的 */
  reload: () => void
  /** 存下用 Chrome 查到的 */
  put: (query: TrendsQuery, result: Pick<TrendsResult, 'timeline' | 'regions' | 'related'>) => void
}

export const useCharts = create<ChartsState>((set, get) => {
  async function pump(): Promise<void> {
    const { source, loading, failure, wanted, charts } = get()
    if (!source || loading || failure) return
    const next = wanted.find((piece) => {
      const entry = charts[chartKey(piece)]
      return !entry || Date.now() - entry.at >= freshFor(piece)
    })
    if (!next) return
    const key = chartKey(next)
    set({ loading: key })
    try {
      const data = await source[next.kind](next.query)
      set((state) => ({ loading: null, charts: { ...state.charts, [key]: { at: Date.now(), data } } }))
    } catch (error) {
      // 取的时候换了一页,这张没人要了,它的报错也不显示
      const missed = get().wanted.some((piece) => chartKey(piece) === key)
      set({ loading: null, failure: missed ? { piece: next, text: error instanceof Error ? error.message : String(error) } : null })
    }
    return pump()
  }

  return {
    source: null,
    demo: false,
    charts: {},
    wanted: [],
    loading: null,
    failure: null,

    bindSource: (source, demo = false) => {
      set({ source, demo })
      void pump()
    },

    want: (pieces) => {
      if (keysOf(pieces) !== keysOf(get().wanted)) set({ wanted: pieces, failure: null })
      void pump()
    },

    retry: () => {
      const { failure, wanted } = get()
      // 没取到的那张排到最后,免得它一直取不到时挡住别的
      const missed = (piece: ChartPiece) => failure !== null && chartKey(piece) === chartKey(failure.piece)
      set({ failure: null, wanted: [...wanted.filter((piece) => !missed(piece)), ...wanted.filter(missed)] })
      void pump()
    },

    reload: () => {
      const { wanted, charts } = get()
      const old = Object.fromEntries(wanted.map(chartKey).filter((key) => charts[key]).map((key) => [key, { ...charts[key], at: 0 }]))
      set({ failure: null, charts: { ...charts, ...old } })
      void pump()
    },

    put: (query, { timeline, regions, related }) => {
      const at = Date.now()
      const found: Array<[ChartPiece, ChartData[ChartKind]]> = query.keywords.length
        ? [
          [{ kind: 'timeline', query }, timeline],
          [{ kind: 'regions', query }, regions],
          ...query.keywords.map((keyword): [ChartPiece, ChartData['related']] => [
            { kind: 'related', query: { ...query, keywords: [keyword] } },
            related.find((group) => group.keyword === keyword) ?? { keyword, top: [], rising: [] },
          ]),
        ]
        : [[{ kind: 'related', query }, related[0]]]
      set((state) => ({
        failure: null,
        charts: { ...state.charts, ...Object.fromEntries(found.map(([piece, data]) => [chartKey(piece), { at, data }])) },
      }))
      void pump()
    },
  }
})

/** 一张图表取到的数据和时间;还没取到是 undefined。 */
export const useChart = <Kind extends ChartKind>(kind: Kind, query: TrendsQuery) =>
  useCharts((state) => state.charts[chartKey({ kind, query })] as ChartEntry<Kind> | undefined)

/** 正在看这一页时,按先后取这些图表。 */
export function useWantedCharts(pieces: ChartPiece[], active: boolean): void {
  const keys = keysOf(pieces)
  useEffect(() => {
    if (active) useCharts.getState().want(pieces)
    // pieces 每次渲染都是新数组,内容变没变看 keys
  }, [active, keys])
}

/** 测试用:清空取过的和正在取的。 */
export function resetChartsForTests(): void {
  useCharts.setState({ source: null, demo: false, charts: {}, wanted: [], loading: null, failure: null })
}
