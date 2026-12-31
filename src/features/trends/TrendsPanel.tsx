import { GlassSelect } from '../../components/GlassMenu'
import { SlidingTabs } from '../../components/SlidingTabs'
import { useAppStore } from '../../store/appStore'
import { TrendsDetail } from './TrendsDetail'
import { TrendsOverview } from './TrendsOverview'
import { TrendsSearch } from './TrendsSearch'
import { TrendsTimeSelect } from './TrendsTimeSelect'
import { GEO_OPTIONS, PROPERTY_OPTIONS, type TrendsProperty, type TrendsQuery } from './trendsProtocol'
import { useTrends, type TrendsTab } from './trendsStore'
import { HOT_TIME_OPTIONS, TIME_OPTIONS, hotSource } from './trendsTime'
import { CATEGORY_OPTIONS, hasTrending } from './trending'
import './TrendsPanel.css'

const TABS: ReadonlyArray<{ value: TrendsTab; label: string }> = [{ value: 'search', label: '搜索' }, { value: 'overview', label: '概览' }]
// 全球和中国没有这几档的热词
const SHORT_TIMES = new Set(['now 4-H', 'now 1-d', 'now 2-d'])

/** 「Google 趋势」页:「搜索」是滚着热词的转盘,「概览」是这段时间的热词看板,点开一个词看它的详情。 */
export function TrendsPanel() {
  const tab = useTrends((state) => state.tab)
  const trail = useTrends((state) => state.trail)
  const showTab = useTrends((state) => state.showTab)
  const visible = useAppStore((state) => state.activeModule === 'trends')
  const detail = trail[trail.length - 1]
  const showing = (page: TrendsTab) => !detail && tab === page

  return (
    <div className="trends-page" data-testid="trends-panel">
      <header className="trends-topbar">
        <SlidingTabs label="Google 趋势" tabs={TABS} value={tab} onChange={showTab} />
        <div className="trends-controls">{detail ? <DetailControls query={detail} /> : <HomeControls overview={tab === 'overview'} />}</div>
      </header>
      {/* 点开详情再回来,转盘停在原处、看板还在原来的位置 */}
      <div className="trends-body" hidden={!showing('search')}><TrendsSearch active={visible && showing('search')} /></div>
      <div className="trends-body" hidden={!showing('overview')}><TrendsOverview active={visible && showing('overview')} /></div>
      {trail.map((query, depth) => (
        <div key={depth} className="trends-body" hidden={query !== detail}><TrendsDetail query={query} active={visible && query === detail} /></div>
      ))}
    </div>
  )
}

function HomeControls({ overview }: { overview: boolean }) {
  const { geo, time, category } = useTrends((state) => state.home)
  const setHome = useTrends((state) => state.setHome)
  const trending = hasTrending(geo)
  return (
    <>
      {overview && hotSource(time, trending).kind === 'trending' && (
        <GlassSelect className="trends-select" aria-label="分类" value={String(category)} onChange={(next) => setHome({ category: Number(next) })} options={CATEGORY_OPTIONS} />
      )}
      <GlassSelect
        className="trends-select"
        aria-label="地区"
        value={geo}
        onChange={(next) => setHome({ geo: next, ...(SHORT_TIMES.has(time) && !hasTrending(next) ? { time: 'now 7-d' } : {}) })}
        options={GEO_OPTIONS}
      />
      <TrendsTimeSelect
        label="时间"
        value={time}
        options={trending ? HOT_TIME_OPTIONS : HOT_TIME_OPTIONS.filter((option) => !SHORT_TIMES.has(option.value))}
        onChange={(next) => setHome({ time: next })}
      />
    </>
  )
}

function DetailControls({ query: { geo, time, property } }: { query: TrendsQuery }) {
  const change = useTrends((state) => state.change)
  return (
    <>
      <GlassSelect className="trends-select" aria-label="地区" value={geo} onChange={(next) => change({ geo: next })} options={GEO_OPTIONS} />
      <TrendsTimeSelect label="时间" value={time} options={TIME_OPTIONS} onChange={(next) => change({ time: next })} />
      <GlassSelect className="trends-select" aria-label="搜索类型" value={property} onChange={(next) => change({ property: next as TrendsProperty })} options={PROPERTY_OPTIONS} />
    </>
  )
}
