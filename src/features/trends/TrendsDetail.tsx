import { useMemo, useState } from 'react'
import { ArrowLeft, RotateCw } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { SlidingTabs } from '../../components/SlidingTabs'
import { Sparkline } from './Sparkline'
import { TrendsChart, TrendsLegend, TrendsTable, keyStyle, seriesColor } from './TrendsChart'
import { TrendsHotTable } from './TrendsHotTable'
import { ChartNotices, TrendsFooter } from './TrendsNotices'
import { ChartBox, SectionHeading, risingRow, topRow } from './TrendsOverview'
import { TrendArrow, trendColor, trendLabel } from './TrendsTrend'
import { chartKey, useChart, useCharts, useWantedCharts, type ChartPiece } from './chartsStore'
import { exploreUrl } from './trendsCharts'
import { formatHeat, valueAt } from './trendsFormat'
import { curveStats, latestWord, trendsInsights } from './trendsInsights'
import type { TrendsPoint, TrendsQuery, TrendsRegion, TrendsRelated } from './trendsProtocol'
import { useTrends } from './trendsStore'
import { timeLabel, type TrendsTime } from './trendsTime'

/** 地区先列这么多个,相关搜索先列这么多条 */
const LIST_ROWS = 10
// 比较多个词时,横条里占到这个比例以上才把百分比写在条里
const SEGMENT_LABEL_MIN = 12
/** 一个词在这几段时间里各是什么走势 */
const TILE_TIMES: TrendsTime[] = ['now 1-d', 'now 7-d', 'today 3-m', 'today 5-y']

const newsUrl = ({ keywords, geo }: TrendsQuery) =>
  `https://news.google.com/search?q=${encodeURIComponent(keywords.join(' OR '))}${geo ? `&gl=${geo}` : ''}`

/** 关键词的详情:结论、热度曲线、几段时间各自的走势(比较多个词时是每个词的)、地区和相关搜索。 */
export function TrendsDetail({ query, active }: { query: TrendsQuery; active: boolean }) {
  const { keywords, geo, time, property } = query
  const multi = keywords.length > 1
  const pieces: ChartPiece[] = [
    { kind: 'timeline', query },
    ...(multi ? [] : TILE_TIMES.map((tile): ChartPiece => ({ kind: 'timeline', query: { ...query, time: tile } }))),
    { kind: 'regions', query },
    ...keywords.map((word): ChartPiece => ({ kind: 'related', query: { ...query, keywords: [word] } })),
  ]
  useWantedCharts(pieces, active)
  const loading = useCharts((state) => state.loading !== null)
  const curves = useChart('timeline', query)
  const regions = useChart('regions', query)
  const related = useCharts(useShallow((state) => keywords.map((word) =>
    state.charts[chartKey({ kind: 'related', query: { ...query, keywords: [word] } })]?.data as TrendsRelated | undefined)))
  const insights = useMemo(
    () => (curves ? trendsInsights({ ...query, timeline: curves.data, regions: regions?.data ?? [], related: related.flatMap((group) => group ?? []) }) : []),
    [query, curves, regions, related],
  )
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const open = (word: string) => useTrends.getState().open({ keywords: [word], geo, time, property })

  return (
    <div className="trends-column">
      <header className="trends-heading trends-title">
        <button type="button" className="trends-back" aria-label="返回" title="返回" onClick={() => useTrends.getState().back()}><ArrowLeft size={18} aria-hidden="true" /></button>
        <h2 title={keywords.join('、')}>{keywords.join('、')}</h2>
        <a className="trends-button" href={newsUrl(query)} target="_blank" rel="noreferrer">看新闻 ↗</a>
        <button type="button" className="trends-button" disabled={loading} onClick={() => useCharts.getState().reload()}><RotateCw size={14} aria-hidden="true" />重新取</button>
      </header>
      <ChartNotices />

      {/* 一个词有四行结论,地区和相关搜索到得晚:先留好高度,下面的图不跟着跳 */}
      <ul className="trends-insights" aria-label="结论" style={{ minHeight: `${(multi ? 1 : 4) * 1.7}em` }}>
        {insights.map((line) => <li key={line.id}>{line.text}</li>)}
      </ul>

      <section className="trends-section" aria-label="热度">
        <SectionHeading
          title="热度"
          aside={curves && curves.data.length > 0 && (
            <button type="button" className="trends-button" onClick={() => setView(view === 'chart' ? 'table' : 'chart')}>{view === 'chart' ? '表格' : '图表'}</button>
          )}
        >
          <p>热度是相对值：所选时间和地区里搜得最多的那一刻是 100，不是搜索次数。</p>
        </SectionHeading>
        <ChartBox points={curves?.data}>
          {(points) => (view === 'chart' ? <TrendsChart keywords={keywords} points={points} /> : <TrendsTable keywords={keywords} points={points} />)}
        </ChartBox>
        {multi && <TrendsLegend keywords={keywords} />}
        <div className="trends-tiles">
          {multi
            ? keywords.map((word, index) => <WordTile key={word} word={word} index={index} points={curves?.data} time={time} onOpen={open} />)
            : TILE_TIMES.map((tile) => <RangeTile key={tile} query={{ ...query, time: tile }} current={tile === time} />)}
        </div>
      </section>

      <Regions keywords={keywords} regions={regions?.data} />
      <Related keywords={keywords} groups={related} onOpen={open} />
      <TrendsFooter at={curves?.at} url={exploreUrl(query)} />
    </div>
  )
}

function Tile({ title, points, index = 0, time, color, current, hint, onClick }: {
  title: string
  points?: TrendsPoint[]
  /** 是 points 里的第几个词 */
  index?: number
  time: TrendsTime
  /** 曲线的颜色;不给就按涨跌 */
  color?: string
  current?: boolean
  hint: string
  onClick: () => void
}) {
  const stats = useMemo(() => (points ? curveStats(points, index) : null), [points, index])
  return (
    <button type="button" className="trends-card trends-tile" aria-pressed={current} title={hint} onClick={onClick}>
      <span className="trends-tile-title">{color && <i className="trends-line-key" style={keyStyle(index)} aria-hidden="true" />}{title}</span>
      <span className="trends-tile-value">
        <strong>{stats?.trend ? formatHeat(stats.trend.recent) : '—'}</strong>
        {stats && <><TrendArrow trend={stats.trend} />{trendLabel(stats.trend)}</>}
      </span>
      <span>{stats ? `${latestWord(time)} ${stats.span.label}比前 ${stats.span.label}` : points ? '搜的人太少，没有数据' : '正在取…'}</span>
      <Sparkline points={points} index={index} color={color ?? trendColor(stats?.trend)} />
    </button>
  )
}

/** 同一个词在另一段时间里的走势,点一下上面的曲线换成这一段。 */
function RangeTile({ query, current }: { query: TrendsQuery; current: boolean }) {
  const curve = useChart('timeline', query)
  const title = timeLabel(query.time)
  return <Tile title={title} points={curve?.data} time={query.time} current={current} hint={`看${title}的曲线`} onClick={() => useTrends.getState().change({ time: query.time })} />
}

/** 比较多个词时每个词的走势,点一下单独看它。 */
function WordTile({ word, index, points, time, onOpen }: { word: string; index: number; points?: TrendsPoint[]; time: TrendsTime; onOpen: (word: string) => void }) {
  return <Tile title={word} points={points} index={index} time={time} color={seriesColor(index)} hint={`看「${word}」的详情`} onClick={() => onOpen(word)} />
}

function Regions({ keywords, regions }: { keywords: string[]; regions?: TrendsRegion[] }) {
  const [expanded, setExpanded] = useState(false)
  const multi = keywords.length > 1
  const ranked = useMemo(() => {
    const known = (regions ?? []).filter((region) => region.values.some((value) => value > 0))
    return multi ? known : known.sort((a, b) => b.values[0] - a.values[0])
  }, [regions, multi])
  return (
    <section className="trends-section" aria-label="地区">
      <SectionHeading
        title="地区"
        aside={ranked.length > LIST_ROWS && (
          <button type="button" className="trends-button" onClick={() => setExpanded(!expanded)}>{expanded ? '收起' : `全部 ${ranked.length} 个地区`}</button>
        )}
      >
        <p>{multi ? '横条是各个词在这个地区的搜索里各占多少。' : '搜得最多的地区是 100，其余按比例。'}</p>
      </SectionHeading>
      <div className="trends-card trends-regions-card">
        {ranked.length === 0
          ? <p className="trends-muted">{regions ? '没有地区数据' : '正在取…'}</p>
          : (
            <ol className="trends-regions">
              {ranked.slice(0, expanded ? undefined : LIST_ROWS).map((region) => (
                <li key={region.code} className="trends-region">
                  <span className="trends-region-name" title={region.name}>{region.name}</span>
                  {multi
                    ? (
                      <span className="trends-share" title={keywords.map((word, index) => `${word} ${valueAt(region, index)}%`).join(' · ')}>
                        {region.values.map((share, index) => share > 0 && (
                          <span key={keywords[index]} className="trends-share-segment" style={{ ...keyStyle(index), flexGrow: share }}>
                            {share >= SEGMENT_LABEL_MIN && `${share}%`}
                          </span>
                        ))}
                      </span>
                    )
                    : (
                      <>
                        <span className="trends-row-track"><span className="trends-bar" style={{ ...keyStyle(0), width: `${region.values[0]}%` }} /></span>
                        <span className="trends-region-value">{region.values[0]}</span>
                      </>
                    )}
                </li>
              ))}
            </ol>
          )}
      </div>
    </section>
  )
}

function Related({ keywords, groups, onOpen }: { keywords: string[]; groups: Array<TrendsRelated | undefined>; onOpen: (word: string) => void }) {
  const [picked, setPicked] = useState(keywords[0])
  const group = groups[keywords.indexOf(picked)]
  return (
    <section className="trends-section" aria-label="相关搜索">
      <SectionHeading
        title="相关搜索"
        aside={keywords.length > 1 && <SlidingTabs label="看哪个词的" tabs={keywords.map((word) => ({ value: word, label: word }))} value={picked} onChange={setPicked} />}
      >
        <p>上升：这段时间搜索量涨得最多的，「暴增」是涨了 5000% 以上。热门：搜得最多的，最多的是 100。</p>
      </SectionHeading>
      {group && (group.rising.length > 0 || group.top.length > 0)
        ? (
          <div key={picked} className="trends-pair">
            <TrendsHotTable columns={['上升', '涨幅']} rows={group.rising.map(risingRow)} pageSize={LIST_ROWS} onOpen={onOpen} />
            <TrendsHotTable columns={['热门', '热度']} rows={group.top.map(topRow)} pageSize={LIST_ROWS} onOpen={onOpen} />
          </div>
        )
        : <div className="trends-card"><p className="trends-muted">{group ? '搜的人太少，没有相关搜索' : '正在取…'}</p></div>}
    </section>
  )
}
