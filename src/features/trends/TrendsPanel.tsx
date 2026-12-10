import { useMemo, useRef, useState } from 'react'
import { Search, Square, TrendingUp } from 'lucide-react'
import { InlineLoader } from 'generative-loaders'
import { EmptyState } from '../../components/EmptyState'
import { GlassSelect } from '../../components/GlassMenu'
import { InfoTip } from '../../components/InfoTip'
import { TrendsChart, TrendsTable, keyStyle } from './TrendsChart'
import { formatRise } from './trendsFormat'
import { trendsInsights } from './trendsInsights'
import {
  DEFAULT_PROPERTY, DEFAULT_TIME, GEO_OPTIONS, MAX_KEYWORDS, PROPERTY_OPTIONS, TIME_OPTIONS,
  parseKeywords, queryLabel,
  type TrendsProperty, type TrendsQuery, type TrendsRelated, type TrendsResult, type TrendsTime,
} from './trendsProtocol'
import { selectShown, useTrends, type TrendsEntry } from './trendsStore'
import './TrendsPanel.css'

// 地区和相关搜索先列这么多条,其余点「全部」展开
const LIST_LIMIT = 10
// 比较多个词时,横条里占到这个比例以上才把百分比写在条里
const SEGMENT_LABEL_MIN = 12
const EXAMPLE_WORD = '露营'

const joinKeywords = (keywords: string[]) => keywords.join('，')

function queriedAt(at: number): string {
  const date = new Date(at)
  const clock = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  return `${date.getMonth() + 1}月${date.getDate()}日 ${clock}`
}

/** 「Google 趋势」页:输入关键词查 Google 趋势,给出按规则算的结论、热度曲线、地区和相关搜索。 */
export function TrendsPanel() {
  const recent = useTrends((state) => state.recent)
  const shown = useTrends(selectShown)
  const running = useTrends((state) => state.running)
  const failure = useTrends((state) => state.failure)
  const inputRef = useRef<HTMLInputElement>(null)
  const [text, setText] = useState(() => joinKeywords(shown?.result.keywords ?? []))
  const [geo, setGeo] = useState(() => shown?.result.geo ?? '')
  const [time, setTime] = useState<TrendsTime>(() => shown?.result.time ?? DEFAULT_TIME)
  const [property, setProperty] = useState<TrendsProperty>(() => shown?.result.property ?? DEFAULT_PROPERTY)
  const [notice, setNotice] = useState('')

  const fillForm = (query: TrendsQuery) => {
    setText(joinKeywords(query.keywords))
    setGeo(query.geo)
    setTime(query.time)
    setProperty(query.property)
    setNotice('')
  }
  const runQuery = (query: TrendsQuery) => {
    fillForm(query)
    useTrends.getState().run(query)
  }
  const submit = () => {
    if (running) {
      useTrends.getState().stop()
      return
    }
    const keywords = parseKeywords(text)
    if (keywords.length === 0) {
      inputRef.current?.focus()
      return
    }
    if (keywords.length > MAX_KEYWORDS) {
      setNotice(`最多比较 ${MAX_KEYWORDS} 个词`)
      return
    }
    setNotice('')
    useTrends.getState().run({ keywords, geo, time, property })
  }
  const openRecent = (entry: TrendsEntry) => {
    fillForm(entry.result)
    useTrends.getState().show(entry.id)
  }

  return (
    <div className="trends-page" data-testid="trends-panel">
      <div className="trends-column">
        <form
          className="trends-query"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <input
            ref={inputRef}
            className="trends-input"
            aria-label="关键词"
            placeholder="输入关键词，多个用逗号隔开"
            value={text}
            onChange={(event) => {
              setText(event.target.value)
              setNotice('')
            }}
          />
          <GlassSelect className="trends-select" aria-label="地区" value={geo} onChange={setGeo} options={GEO_OPTIONS} />
          <GlassSelect className="trends-select" aria-label="时间范围" value={time} onChange={(value) => setTime(value as TrendsTime)} options={TIME_OPTIONS} />
          <GlassSelect className="trends-select" aria-label="搜索类型" value={property} onChange={(value) => setProperty(value as TrendsProperty)} options={PROPERTY_OPTIONS} />
          <button type="submit" className="trends-submit" data-running={running ? 'true' : undefined}>
            {running ? <Square size={14} aria-hidden="true" /> : <Search size={15} aria-hidden="true" />}
            {running ? '停止' : '查询'}
          </button>
        </form>
        {notice && <p className="trends-notice" role="alert">{notice}</p>}

        {recent.length > 0 && (
          <div className="trends-recent" role="group" aria-label="最近">
            <span className="trends-recent-label">最近</span>
            {recent.map((entry) => {
              const label = queryLabel(entry.result)
              return (
                <button key={entry.id} type="button" className="trends-chip" aria-pressed={entry.id === shown?.id} title={label} onClick={() => openRecent(entry)}>
                  {label}
                </button>
              )
            })}
          </div>
        )}

        {running && (
          <div className="trends-status" role="status">
            <InlineLoader variant="spark" size={16} />
            {running.windowHidden ? 'Chrome 里的查询窗口被挡住了：点一下任务栏里的 Chrome，把它切到最前面' : '正在 Chrome 里打开 Google 趋势…'}
          </div>
        )}
        {failure && !running && (
          <div className="trends-failure" role="alert">
            <span>
              {failure.text}
              {failure.detail && <InfoTip label="详细信息"><p className="trends-failure-detail">{failure.detail}</p></InfoTip>}
            </span>
            <button type="button" onClick={() => runQuery(failure.query)}>重试</button>
          </div>
        )}

        {shown
          ? (
            <TrendsResultView
              key={shown.id}
              entry={shown}
              busy={!!running}
              onSearch={(word) => runQuery({ keywords: [word], geo: shown.result.geo, time: shown.result.time, property: shown.result.property })}
            />
          )
          : !running && !failure && (
            <EmptyState
              className="trends-empty"
              title="输入一个词，看它在 Google 上的搜索热度"
              icon={<TrendingUp size={22} />}
              action={{
                label: `试试「${EXAMPLE_WORD}」`,
                testId: 'trends-example',
                onClick: () => runQuery({ keywords: [EXAMPLE_WORD], geo: '', time: DEFAULT_TIME, property: DEFAULT_PROPERTY }),
              }}
            />
          )}
      </div>
    </div>
  )
}

function TrendsResultView({ entry, busy, onSearch }: { entry: TrendsEntry; busy: boolean; onSearch: (word: string) => void }) {
  const { result } = entry
  const insights = useMemo(() => trendsInsights(result), [result])
  const multi = result.keywords.length > 1
  const [view, setView] = useState<'chart' | 'table'>('chart')

  return (
    <div className="trends-result" data-busy={busy ? 'true' : undefined} aria-busy={busy}>
      {insights.length > 0 && (
        <ul className="trends-insights" aria-label="结论">
          {insights.map((line) => (
            <li key={line.id}>
              {multi && line.keyword !== undefined && <i className="trends-line-key" style={keyStyle(line.keyword)} aria-hidden="true" />}
              {line.text}
            </li>
          ))}
        </ul>
      )}

      <section className="trends-card" aria-label="热度">
        <header className="trends-card-header">
          <h2>
            热度
            <InfoTip label="热度是什么"><p>热度是相对值：所选时间和地区里搜得最多的那一刻是 100，不是搜索次数。</p></InfoTip>
          </h2>
          {multi && (
            <ul className="trends-legend" aria-label="图例">
              {result.keywords.map((word, index) => (
                <li key={word}><i className="trends-line-key" style={keyStyle(index)} aria-hidden="true" />{word}</li>
              ))}
            </ul>
          )}
          <button type="button" className="trends-view-toggle" onClick={() => setView(view === 'chart' ? 'table' : 'chart')}>
            {view === 'chart' ? '表格' : '图表'}
          </button>
        </header>
        {view === 'chart' ? <TrendsChart result={result} /> : <TrendsTable result={result} />}
      </section>

      <TrendsRegions result={result} />
      <TrendsRelatedSection result={result} onSearch={onSearch} />

      <footer className="trends-footer">
        <span>{result.demo ? '演示数据' : `数据来自 Google 趋势 · ${queriedAt(entry.at)} 查询`}</span>
        <a href={result.url} target="_blank" rel="noreferrer">在 Google 趋势里打开 ↗</a>
      </footer>
    </div>
  )
}

function TrendsRegions({ result }: { result: TrendsResult }) {
  const [expanded, setExpanded] = useState(false)
  const multi = result.keywords.length > 1
  const regions = multi
    ? result.regions.filter((region) => region.values.some((value) => value > 0))
    : result.regions.filter((region) => region.values[0] > 0).sort((a, b) => b.values[0] - a.values[0])
  const visible = expanded ? regions : regions.slice(0, LIST_LIMIT)
  return (
    <section className="trends-card" aria-label="地区">
      <header className="trends-card-header">
        <h2>
          地区
          <InfoTip label="地区热度是什么">
            <p>{multi ? '横条是各个词在这个地区的搜索里各占多少。' : '搜得最多的地区是 100，其余按比例。'}</p>
          </InfoTip>
        </h2>
      </header>
      {regions.length === 0
        ? <p className="trends-muted">搜的人太少，没有地区数据</p>
        : (
          <ol className="trends-regions">
            {visible.map((region) => (
              <li key={region.code} className="trends-region">
                <span className="trends-region-name" title={region.name}>{region.name}</span>
                {multi
                  ? (
                    <span className="trends-share" title={result.keywords.map((word, index) => `${word} ${region.values[index]}%`).join(' · ')}>
                      {region.values.map((share, index) => share > 0 && (
                        <span key={result.keywords[index]} className="trends-share-segment" style={{ ...keyStyle(index), flexGrow: share }}>
                          {share >= SEGMENT_LABEL_MIN && `${share}%`}
                        </span>
                      ))}
                    </span>
                  )
                  : (
                    <>
                      <span className="trends-bar-track"><span className="trends-bar" style={{ ...keyStyle(0), width: `${region.values[0]}%` }} /></span>
                      <span className="trends-region-value">{region.values[0]}</span>
                    </>
                  )}
              </li>
            ))}
          </ol>
        )}
      {regions.length > LIST_LIMIT && (
        <button type="button" className="trends-more" onClick={() => setExpanded(!expanded)}>
          {expanded ? '收起' : `全部 ${regions.length} 个地区`}
        </button>
      )}
    </section>
  )
}

function TrendsRelatedSection({ result, onSearch }: { result: TrendsResult; onSearch: (word: string) => void }) {
  const multi = result.keywords.length > 1
  const groups = result.keywords.flatMap((word, index) => {
    const group = result.related.find((item) => item.keyword === word)
    return group && (group.top.length || group.rising.length) ? [{ group, index }] : []
  })
  return (
    <section className="trends-card" aria-label="相关搜索">
      <header className="trends-card-header">
        <h2>
          相关搜索
          <InfoTip label="相关搜索是什么">
            <p>上升：这段时间搜索量涨得最多的，「暴增」是涨了 5000% 以上。热门：搜得最多的，最多的是 100。点一条就用它查。</p>
          </InfoTip>
        </h2>
      </header>
      {groups.length === 0
        ? <p className="trends-muted">搜的人太少，没有相关搜索</p>
        : groups.map(({ group, index }) => <RelatedGroup key={group.keyword} group={group} index={index} showTitle={multi} onSearch={onSearch} />)}
    </section>
  )
}

function RelatedGroup({ group, index, showTitle, onSearch }: { group: TrendsRelated; index: number; showTitle: boolean; onSearch: (word: string) => void }) {
  const [expanded, setExpanded] = useState(false)
  const longest = Math.max(group.rising.length, group.top.length)
  const column = (label: string, items: TrendsRelated['rising'], valueOf: (item: TrendsRelated['rising'][number]) => string) => (
    <div className="trends-related-column">
      <h3>{label}</h3>
      {items.length === 0
        ? <p className="trends-muted">没有</p>
        : (
          <ol>
            {(expanded ? items : items.slice(0, LIST_LIMIT)).map((item, position) => (
              <li key={`${position}-${item.query}`}>
                <button type="button" className="trends-related-item" title={`用「${item.query}」查`} onClick={() => onSearch(item.query)}>
                  <span className="trends-related-query">{item.query}</span>
                  <span className="trends-related-value">{valueOf(item)}</span>
                </button>
              </li>
            ))}
          </ol>
        )}
    </div>
  )
  return (
    <div className="trends-related-group">
      {showTitle && <h3 className="trends-related-title"><i className="trends-line-key" style={keyStyle(index)} aria-hidden="true" />{group.keyword}</h3>}
      <div className="trends-related-columns">
        {column('上升', group.rising, (item) => formatRise(item.change))}
        {column('热门', group.top, (item) => String(item.value))}
      </div>
      {longest > LIST_LIMIT && (
        <button type="button" className="trends-more" onClick={() => setExpanded(!expanded)}>
          {expanded ? '收起' : `全部 ${longest} 条`}
        </button>
      )}
    </div>
  )
}
