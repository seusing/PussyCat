import { useMemo, type ReactNode } from 'react'
import { InlineLoader } from 'generative-loaders'
import { InfoTip } from '../../components/InfoTip'
import { Sparkline } from './Sparkline'
import { TrendsBreakdown, type BreakdownPart } from './TrendsBreakdown'
import { TrendsChart, TrendsLegend, seriesColor } from './TrendsChart'
import { TrendsHotTable, riseBadge, type HotRow } from './TrendsHotTable'
import { ChartNotices, FailureRow, TrendsFooter } from './TrendsNotices'
import { TrendArrow, trendColor, trendLabel } from './TrendsTrend'
import { useChart, useCharts, useWantedCharts, type ChartPiece } from './chartsStore'
import { useHotWords, type HotWords } from './hotWords'
import { formatHeat, formatPeak, formatRise, formatSince, formatVolume } from './trendsFormat'
import { curveStats, type CurveStats, type Span } from './trendsInsights'
import { BREAKOUT, DEFAULT_PROPERTY, type TrendsQuery, type TrendsRelatedItem } from './trendsProtocol'
import { useTrends } from './trendsStore'
import { untilNow, type TrendsTime } from './trendsTime'
import { ALL_CATEGORIES, categoryShares, startBands, volumeBands, type Band, type TrendingWord } from './trending'

/** 搜得最多的这么多个词各有一张卡,其余的在表里 */
const CARD_COUNT = 12
/** 放在一张图里比的词 */
const COMPARE_COUNT = 5
const PAGE_SIZE = 50
/** 更长时间的热词,每张表先列这么多行 */
const LIST_ROWS = 25
/** 突然火起来的词变得快,只拿很短的一段和前一段比 */
const RECENT: Record<string, Span> = { 'now 1-d': { days: 1 / 24, label: '1 小时' }, 'now 7-d': { days: 1 / 4, label: '6 小时' } }

type Fact = [value: string, label: string]
type Word = { term: string; value: string; facts: (stats: CurveStats | null) => Fact[] }

// 早就结束的一段时间里,最近一段和现在是它的最后
const recentFact = (stats: CurveStats | null, time: TrendsTime, label: string): Fact =>
  [trendLabel(stats?.trend), `${untilNow(time) ? '近' : '最后'} ${stats?.span.label ?? label}`]
const nowWord = (time: TrendsTime) => (untilNow(time) ? '现在' : '结束时')
const peakFact = (stats: CurveStats | null): Fact => [stats ? formatPeak(stats.peak, stats.granularity) : '—', '最高']

function trendingCard({ term, volume, growth, start }: TrendingWord, time: TrendsTime): Word {
  return {
    term,
    value: formatVolume(volume),
    facts: (stats) => [[formatRise(growth), '涨幅'], [formatSince(start), '开始'], recentFact(stats, time, RECENT[time].label), peakFact(stats)],
  }
}

function listCard(term: string, value: string, time: TrendsTime): Word {
  return {
    term,
    value,
    facts: (stats) => [
      recentFact(stats, time, '一段'), peakFact(stats),
      [stats?.trend ? formatHeat(stats.trend.recent) : '—', nowWord(time)], [stats ? formatHeat(stats.usual) : '—', '平时'],
    ],
  }
}

/** 「概览」:这段时间的热词看板。搜得最多的各一张卡,前几个放在一张图里比,再是占比和其余的词。 */
export function TrendsOverview({ active }: { active: boolean }) {
  const hot = useHotWords(active)
  const geo = useTrends((state) => state.home.geo)
  const category = useTrends((state) => state.home.category)
  const { lists, curveTime } = hot
  const ranked = hot.words
  const picked = useMemo(
    () => (category === ALL_CATEGORIES ? ranked : ranked.filter(({ categories }) => categories.includes(category))),
    [ranked, category],
  )
  const cards = useMemo(() => {
    if (!lists) return picked.slice(0, CARD_COUNT).map((word) => trendingCard(word, curveTime))
    // 2004 年至今没有更早的一段可比,没有上升的词
    return lists.rising.length
      ? lists.rising.slice(0, CARD_COUNT).map(({ query, change }) => listCard(query, formatRise(change), curveTime))
      : lists.top.slice(0, CARD_COUNT).map(({ query, value }) => listCard(query, String(value), curveTime))
  }, [picked, lists, curveTime])

  const queryOf = (...keywords: string[]): TrendsQuery => ({ keywords, geo, time: curveTime, property: DEFAULT_PROPERTY })
  const compared = queryOf(...cards.slice(0, COMPARE_COUNT).map(({ term }) => term))
  const pieces: ChartPiece[] = [
    ...hot.pieces,
    ...cards.map(({ term }): ChartPiece => ({ kind: 'timeline', query: queryOf(term) })),
    ...(compared.keywords.length > 1 ? [{ kind: 'timeline', query: compared } as const] : []),
  ]
  useWantedCharts(pieces, active)
  const loadingCharts = useCharts((state) => state.loading !== null)
  const open = (word: string) => useTrends.getState().open(queryOf(word))

  return (
    <div className="trends-column">
      {hot.failure && <FailureRow text={hot.failure} onRetry={hot.refresh} />}
      <ChartNotices />
      {cards.length === 0 && <EmptyLine hot={hot} filtered={ranked.length > 0} />}
      {cards.length > 0 && (
        <section className="trends-section" aria-label="热词">
          <SectionHeading title={lists ? '涨得最快的词' : '突然火起来的词'}>
            <p>
              {lists
                ? `和前一段同样长的时间比，搜索量涨得最多的；「暴增」是涨了 5000% 以上。${nowWord(curveTime)}和平时是热度，这段时间里最高的那一刻是 100。`
                : '搜索量突然涨上去的词，搜得多的在前。搜索量是 Google 给的大概数，涨幅最多写到 1,000%。'}
            </p>
          </SectionHeading>
          <ol className="trends-words">
            {cards.map((word) => <li key={word.term}><WordCard word={word} query={queryOf(word.term)} onOpen={open} /></li>)}
          </ol>
        </section>
      )}
      {compared.keywords.length > 1 && <Comparison query={compared} />}
      {hot.source.kind === 'trending' && picked.length > 0 && (
        <TrendingRest ranked={ranked} picked={picked} category={category} hours={hot.source.hours} onOpen={open} />
      )}
      {lists && (
        <section className="trends-section trends-pair" aria-label="全部热词">
          <TrendsHotTable columns={['上升', '涨幅']} rows={lists.rising.map(risingRow)} pageSize={LIST_ROWS} onOpen={open} />
          <TrendsHotTable columns={['热门', '热度']} rows={lists.top.map(topRow)} pageSize={LIST_ROWS} onOpen={open} />
        </section>
      )}
      {hot.at !== undefined && <TrendsFooter at={hot.at} url={hot.url} refreshing={hot.loading || loadingCharts} onRefresh={hot.refresh} />}
    </div>
  )
}

export const risingRow = ({ query, change }: TrendsRelatedItem): HotRow => ({ term: query, size: Math.min(change, BREAKOUT), value: formatRise(change) })
export const topRow = ({ query, value }: TrendsRelatedItem): HotRow => ({ term: query, size: value, value: String(value) })

export function SectionHeading({ title, children, aside }: { title: string; /** 放在 ⓘ 里的说明 */ children?: ReactNode; aside?: ReactNode }) {
  return (
    <header className="trends-heading">
      <h2>{title}{children && <InfoTip label={`${title}是什么`}>{children}</InfoTip>}</h2>
      {aside}
    </header>
  )
}

/** 还没有词,或者筛完没有了 */
function EmptyLine({ hot, filtered }: { hot: HotWords; filtered: boolean }) {
  if (filtered) return <p className="trends-muted">没有这一类的热词</p>
  if (hot.source.kind === 'none') return <p className="trends-muted">这个地区没有最近几天的热词，换成过去 7 天或更早的时间</p>
  if (hot.at !== undefined) return <p className="trends-muted">这段时间没有热词</p>
  return hot.loading ? <div className="trends-status" role="status"><InlineLoader variant="spark" size={16} />正在取热词…</div> : null
}

function WordCard({ word: { term, value, facts }, query, onOpen }: { word: Word; query: TrendsQuery; onOpen: (word: string) => void }) {
  const curve = useChart('timeline', query)
  const stats = useMemo(() => (curve ? curveStats(curve.data, 0, RECENT[query.time]) : null), [curve, query.time])
  return (
    <button type="button" className="trends-card trends-word" title={`看「${term}」的详情`} onClick={() => onOpen(term)}>
      <span className="trends-word-term">{term}</span>
      <strong>{value}<TrendArrow trend={stats?.trend} /></strong>
      <Sparkline points={curve?.data} color={trendColor(stats?.trend)} />
      <span className="trends-facts">
        {facts(stats).map(([figure, label]) => <span key={label}><b>{figure}</b> {label}</span>)}
      </span>
    </button>
  )
}

function Comparison({ query }: { query: TrendsQuery }) {
  const curves = useChart('timeline', query)
  return (
    <section className="trends-section" aria-label="热度对比">
      <SectionHeading
        title="热度对比"
        aside={<button type="button" className="trends-button" onClick={() => useTrends.getState().open(query)}>看详情</button>}
      >
        <p>热度是相对值：这几个词里搜得最多的那一刻是 100，不是搜索次数。</p>
      </SectionHeading>
      <div className="trends-card trends-compare">
        <ChartBox points={curves?.data}>{(points) => <TrendsChart keywords={query.keywords} points={points} area />}</ChartBox>
        <TrendsLegend keywords={query.keywords} />
      </div>
    </section>
  )
}

/** 图表的位置:还没取到时写着正在取,Google 没有数据时写明。 */
export function ChartBox<T>({ points, children }: { points?: T[]; children: (points: T[]) => ReactNode }) {
  if (points?.length) return <>{children(points)}</>
  return (
    <div className="trends-chart-empty">
      {points ? '搜的人太少，Google 没有数据' : <span className="trends-status" role="status"><InlineLoader variant="spark" size={16} />正在取曲线…</span>}
    </div>
  )
}

const bandParts = (bands: Band[]): BreakdownPart[] => bands.map(({ step, label, ratio }) => ({ id: step, label, ratio, color: `var(--trends-ramp-${step + 1})` }))

/** 分类、搜索量和开始时间各占多少,还有没上卡片的词。 */
function TrendingRest({ ranked, picked, category, hours, onOpen }: {
  ranked: TrendingWord[]
  /** 按分类筛过的 */
  picked: TrendingWord[]
  category: number
  hours: number
  onOpen: (word: string) => void
}) {
  const setHome = useTrends((state) => state.setHome)
  const categories = useMemo((): BreakdownPart[] => {
    const shares = categoryShares(ranked)
    const rest = shares.filter(({ color }) => color === null).reduce((sum, { ratio }) => sum + ratio, 0)
    return [
      ...shares.filter(({ color }) => color !== null).map(({ id, label, ratio, color }) => ({ id, label, ratio, color: seriesColor(color) })),
      ...(rest > 0 ? [{ id: ALL_CATEGORIES, label: '其余', ratio: rest, color: seriesColor(null) }] : []),
    ]
  }, [ranked])
  const rows = picked.slice(CARD_COUNT).map(({ term, volume, growth, start }): HotRow => ({
    term, size: volume, value: formatVolume(volume), more: [formatSince(start), riseBadge(formatRise(growth))],
  }))

  return (
    <>
      <section className="trends-section" aria-label="分布">
        <SectionHeading title="分布" />
        <div className="trends-breakdowns">
          <TrendsBreakdown
            title="分类"
            parts={categories}
            picked={category === ALL_CATEGORIES ? undefined : categories.find(({ id }) => id === category)?.id ?? ALL_CATEGORIES}
            pickable={(id) => id !== ALL_CATEGORIES}
            onPick={(id) => setHome({ category: id === category ? ALL_CATEGORIES : id })}
          />
          <TrendsBreakdown title="搜索量" parts={bandParts(volumeBands(picked))} />
          <TrendsBreakdown title="什么时候火的" parts={bandParts(startBands(picked, hours))} />
        </div>
      </section>
      {rows.length > 0 && (
        <section className="trends-section" aria-label="更多热词">
          <SectionHeading title="更多热词" />
          <TrendsHotTable key={category} columns={['词', '搜索量', '开始', '涨幅']} rows={rows} pageSize={PAGE_SIZE} onOpen={onOpen} />
        </section>
      )}
    </>
  )
}
