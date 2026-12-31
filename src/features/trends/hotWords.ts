import { useEffect, useMemo } from 'react'
import { useChart, useCharts, type ChartPiece } from './chartsStore'
import { exploreUrl } from './trendsCharts'
import { DEFAULT_PROPERTY, type TrendsQuery, type TrendsRelated } from './trendsProtocol'
import { trendingKey, useTrends } from './trendsStore'
import { hotSource, type HotSource, type TrendsTime } from './trendsTime'
import { hasTrending, rankTrending, trendingUrl, type TrendingWord } from './trending'

export type HotWords = {
  source: HotSource
  /** 取到的时间;还没取到是 undefined */
  at?: number
  /** 「时下流行」的词,搜得多的在前 */
  words: TrendingWord[]
  /** 更长时间的热词:涨得最快的和搜得最多的 */
  lists?: TrendsRelated
  /** 要取的图表;「时下流行」不用图表 */
  pieces: ChartPiece[]
  loading: boolean
  /** 「时下流行」没取到的原因;图表没取到的在 useCharts 里 */
  failure: string
  refresh: () => void
  /** 在 Google 趋势网站上的地址 */
  url: string
  /** 从榜里点开一个词,看这么长时间的曲线 */
  curveTime: TrendsTime
}

/** 选着的地区和时间的热词。正在看(active)时放久了就重取;图表由页面自己用 useWantedCharts 取。 */
export function useHotWords(active: boolean): HotWords {
  const geo = useTrends((state) => state.home.geo)
  const time = useTrends((state) => state.home.time)
  const refreshTrending = useTrends((state) => state.refreshTrending)
  const source = useMemo(() => hotSource(time, hasTrending(geo)), [geo, time])
  const hours = source.kind === 'trending' ? source.hours : 0
  const key = trendingKey(geo, hours)
  const entry = useTrends((state) => state.trending[key])
  const loading = useTrends((state) => state.trendingLoading === key)
  const failure = useTrends((state) => (state.trendingFailure?.key === key ? state.trendingFailure.text : ''))
  useEffect(() => {
    if (active && hours) void refreshTrending(geo, hours)
  }, [active, geo, hours, refreshTrending])

  const query = useMemo((): TrendsQuery => ({ keywords: [], geo, time, property: DEFAULT_PROPERTY }), [geo, time])
  const chart = useChart('related', query)
  const words = useMemo(() => (source.kind === 'trending' ? rankTrending(entry?.words ?? [], source) : []), [entry, source])

  if (source.kind === 'trending') {
    return {
      source, at: entry?.at, words, pieces: [], loading, failure,
      refresh: () => {
        void refreshTrending(geo, hours, true)
        useCharts.getState().reload()
      },
      url: trendingUrl(geo, hours),
      curveTime: hours <= 24 ? 'now 1-d' : 'now 7-d',
    }
  }
  const pieces: ChartPiece[] = source.kind === 'explore' ? [{ kind: 'related', query }] : []
  return {
    source, at: chart?.at, words, lists: chart?.data, pieces, loading: pieces.length > 0 && !chart, failure: '',
    refresh: () => useCharts.getState().reload(),
    url: exploreUrl(query),
    curveTime: time,
  }
}
