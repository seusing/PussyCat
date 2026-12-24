import { useEffect, useMemo, useState } from 'react'
import { RotateCw, TrendingUp } from 'lucide-react'
import { InlineLoader } from 'generative-loaders'
import { EmptyState } from '../../components/EmptyState'
import { GlassSelect } from '../../components/GlassMenu'
import { InfoTip } from '../../components/InfoTip'
import { useAppStore } from '../../store/appStore'
import { TrendsRelatedGroup } from './TrendsRelatedGroup'
import { TrendsTimeSelect } from './TrendsTimeSelect'
import { formatRise, formatSince, formatVolume, momentLabel } from './trendsFormat'
import { DEFAULT_PROPERTY, GEO_OPTIONS, type TrendsQuery } from './trendsProtocol'
import { trendingKey, useTrends } from './trendsStore'
import { HOT_TIME_OPTIONS, hotSource, timeLabel, type HotSource, type TrendsTime } from './trendsTime'
import { CATEGORY_OPTIONS, hasTrending, rankTrending, trendingUrl } from './trending'

const PAGE_SIZE = 50
// 探索页的热词每栏先列这么多条
const HOT_ROWS = 25
const SHORT_TIMES = new Set<TrendsTime>(['now 4-H', 'now 1-d', 'now 2-d'])

/** 首页:选地区和时间看热词。最近 7 天的直接取,更早的点「查询」开 Chrome 查;点一个词就用它查。 */
export function TrendsHome({ onSearch }: { onSearch: (query: TrendsQuery) => void }) {
  const home = useTrends((state) => state.home)
  const running = useTrends((state) => state.running)
  const setHome = useTrends((state) => state.setHome)
  const { geo, time, category } = home
  const recentList = hasTrending(geo)
  const source = hotSource(time, recentList)
  const trending = source.kind === 'trending'
  const entry = useTrends((state) => state.hot.find((item) => item.geo === geo && item.time === time))
  const runHot = () => useTrends.getState().run({ keywords: [], geo, time, property: DEFAULT_PROPERTY })
  const chooseGeo = (next: string) => {
    // 全球和中国没有短时间的榜
    setHome({ geo: next, ...(SHORT_TIMES.has(time) && !hasTrending(next) ? { time: 'now 7-d' } : {}) })
  }

  return (
    <section className="trends-card trends-home" aria-label="热词" aria-busy={!!running}>
      <header className="trends-card-header trends-home-header">
        <h2>
          {trending ? '突然火起来的词' : '热词'}
          <InfoTip label="热词怎么来的">
            <p>
              {trending
                ? '搜索量突然涨上去的词，搜得多的在前。搜索量是 Google 给的大概数。点一个词看它的热度。'
                : '上升：和前一段同样长的时间比，搜索量涨得最多的，「暴增」是涨了 5000% 以上。热门：搜得最多的，最多的是 100。点一个词看它的热度。'}
            </p>
          </InfoTip>
        </h2>
        <div className="trends-home-controls">
          <GlassSelect className="trends-select" aria-label="热词地区" value={geo} onChange={chooseGeo} options={GEO_OPTIONS} />
          <TrendsTimeSelect
            label="热词时间"
            value={time}
            options={recentList ? HOT_TIME_OPTIONS : HOT_TIME_OPTIONS.filter((option) => !SHORT_TIMES.has(option.value))}
            onChange={(next) => setHome({ time: next })}
          />
          {trending && (
            <GlassSelect className="trends-select" aria-label="热词分类" value={String(category)} onChange={(next) => setHome({ category: Number(next) })} options={CATEGORY_OPTIONS} />
          )}
        </div>
      </header>
      {source.kind === 'none' && <p className="trends-muted">这个地区没有最近几天的热词，换成过去 7 天或更早的时间</p>}
      {source.kind === 'trending' && (
        <TrendingList
          key={`${geo} ${time} ${category}`}
          geo={geo}
          source={source}
          category={category}
          onSearch={(word) => onSearch({ keywords: [word], geo, time: 'now 7-d', property: DEFAULT_PROPERTY })}
        />
      )}
      {source.kind === 'explore' && (entry
        ? (
          <>
            <TrendsRelatedGroup
              key={`${geo} ${time}`}
              group={{ keyword: '', rising: entry.rising, top: entry.top }}
              limit={HOT_ROWS}
              onSearch={(word) => onSearch({ keywords: [word], geo, time, property: DEFAULT_PROPERTY })}
            />
            <HomeFooter at={entry.at} url={entry.url} demo={entry.demo} refreshing={!!running} onRefresh={runHot} />
          </>
        )
        : !running && (
          <EmptyState
            className="trends-home-ask"
            title={`${timeLabel(time)}的热词要打开 Chrome 查`}
            icon={<TrendingUp size={22} />}
            action={{ label: '查询', testId: 'trends-hot-run', onClick: runHot }}
          />
        ))}
    </section>
  )
}

function TrendingList({ geo, source, category, onSearch }: {
  geo: string
  source: Extract<HotSource, { kind: 'trending' }>
  category: number
  onSearch: (word: string) => void
}) {
  const { hours, from, to } = source
  const key = trendingKey(geo, hours)
  const entry = useTrends((state) => state.trending[key])
  const loading = useTrends((state) => state.trendingLoading === key)
  const failure = useTrends((state) => (state.trendingFailure?.key === key ? state.trendingFailure.text : ''))
  const refreshTrending = useTrends((state) => state.refreshTrending)
  // 切走再切回来时,放久了的榜重取一次
  const active = useAppStore((state) => state.activeModule === 'trends')
  const [count, setCount] = useState(PAGE_SIZE)
  useEffect(() => {
    if (active) void refreshTrending(geo, hours)
  }, [active, geo, hours, refreshTrending])
  const words = useMemo(() => rankTrending(entry?.words ?? [], { from, to, category }), [entry, from, to, category])

  return (
    <>
      {failure && (
        <div className="trends-failure" role="alert">
          <span>{failure}</span>
          <button type="button" onClick={() => void refreshTrending(geo, hours, true)}>重试</button>
        </div>
      )}
      {!entry && loading && <div className="trends-status" role="status"><InlineLoader variant="spark" size={16} />正在取热词…</div>}
      {entry && words.length === 0 && <p className="trends-muted">这段时间没有热词</p>}
      {entry && words.length > 0 && (
        <>
          <div className="trends-hot-row trends-hot-head" aria-hidden="true"><span /><span /><span>搜索量</span><span>涨幅</span><span>开始</span></div>
          <ol className="trends-hot">
            {words.slice(0, count).map((word, index) => (
              <li key={`${word.term} ${word.start}`}>
                <button type="button" className="trends-hot-row" title={`用「${word.term}」查`} onClick={() => onSearch(word.term)}>
                  <span className="trends-hot-rank">{index + 1}</span>
                  <span className="trends-hot-term">{word.term}</span>
                  <span>{formatVolume(word.volume)}</span>
                  <span>{formatRise(word.growth)}</span>
                  <span>{formatSince(word.start)}</span>
                </button>
              </li>
            ))}
          </ol>
          {words.length > count && (
            <button type="button" className="trends-more" onClick={() => setCount(count + PAGE_SIZE)}>再看 {Math.min(PAGE_SIZE, words.length - count)} 个</button>
          )}
        </>
      )}
      {entry && <HomeFooter at={entry.at} url={trendingUrl(geo, hours)} refreshing={loading} onRefresh={() => void refreshTrending(geo, hours, true)} />}
    </>
  )
}

function HomeFooter({ at, url, demo, refreshing, onRefresh }: { at: number; url: string; demo?: boolean; refreshing: boolean; onRefresh: () => void }) {
  return (
    <footer className="trends-footer trends-home-footer">
      <span>
        {demo ? '演示数据' : `数据来自 Google 趋势 · ${momentLabel(at)} 更新`}
        <button type="button" className="trends-refresh" aria-label="重新取热词" title="重新取" disabled={refreshing} data-spinning={refreshing || undefined} onClick={onRefresh}>
          <RotateCw size={12} aria-hidden="true" />
        </button>
      </span>
      <a href={url} target="_blank" rel="noreferrer">在 Google 趋势里打开 ↗</a>
    </footer>
  )
}
