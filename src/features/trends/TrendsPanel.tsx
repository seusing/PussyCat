import { useEffect, useMemo, useRef, useState } from 'react'
import { Search, Square } from 'lucide-react'
import { InlineLoader } from 'generative-loaders'
import { GlassSelect } from '../../components/GlassMenu'
import { InfoTip } from '../../components/InfoTip'
import { TrendsChart, TrendsTable, keyStyle } from './TrendsChart'
import { TrendsHome } from './TrendsHome'
import { TrendsRelatedGroup } from './TrendsRelatedGroup'
import { TrendsTimeSelect } from './TrendsTimeSelect'
import { momentLabel } from './trendsFormat'
import { trendsInsights } from './trendsInsights'
import {
  DEFAULT_PROPERTY, GEO_OPTIONS, MAX_KEYWORDS, PROPERTY_OPTIONS,
  parseKeywords, queryLabel,
  type TrendsProperty, type TrendsQuery, type TrendsResult,
} from './trendsProtocol'
import { selectShown, useTrends, type TrendsEntry } from './trendsStore'
import { DEFAULT_TIME, TIME_OPTIONS, type TrendsTime } from './trendsTime'
import './TrendsPanel.css'

// 地区和相关搜索先列这么多条,其余点「全部」展开
const LIST_LIMIT = 10
// 比较多个词时,横条里占到这个比例以上才把百分比写在条里
const SEGMENT_LABEL_MIN = 12

const joinKeywords = (keywords: string[]) => keywords.join('，')

/** 「Google 趋势」页:首页是热词;输入关键词查 Google 趋势,给出按规则算的结论、热度曲线、地区和相关搜索。 */
export function TrendsPanel() {
  const recent = useTrends((state) => state.recent)
  const shown = useTrends(selectShown)
  const running = useTrends((state) => state.running)
  const failure = useTrends((state) => state.failure)
  const inputRef = useRef<HTMLInputElement>(null)
  const pageRef = useRef<HTMLDivElement>(null)
  const [text, setText] = useState(() => joinKeywords(shown?.result.keywords ?? []))
  const [geo, setGeo] = useState(() => shown?.result.geo ?? '')
  const [time, setTime] = useState<TrendsTime>(() => shown?.result.time ?? DEFAULT_TIME)
  const [property, setProperty] = useState<TrendsProperty>(() => shown?.result.property ?? DEFAULT_PROPERTY)
  const [notice, setNotice] = useState('')

  // 首页的榜很长,在下面点了一个词,结果出来要从头看
  useEffect(() => { pageRef.current?.scrollTo?.({ top: 0 }) }, [shown?.id])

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
  const retry = (query: TrendsQuery) => {
    if (query.keywords.length > 0) runQuery(query)
    else useTrends.getState().run(query)
  }

  return (
    <div ref={pageRef} className="trends-page" data-testid="trends-panel">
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
          <TrendsTimeSelect label="时间范围" value={time} options={TIME_OPTIONS} onChange={setTime} />
          <GlassSelect className="trends-select" aria-label="搜索类型" value={property} onChange={(value) => setProperty(value as TrendsProperty)} options={PROPERTY_OPTIONS} />
          <button type="submit" className="trends-submit" data-running={running ? 'true' : undefined}>
            {running ? <Square size={14} aria-hidden="true" /> : <Search size={15} aria-hidden="true" />}
            {running ? '停止' : '查询'}
          </button>
        </form>
        {notice && <p className="trends-notice" role="alert">{notice}</p>}

        {recent.length > 0 && (
          <div className="trends-recent">
            <button type="button" className="trends-chip" aria-pressed={!shown} onClick={() => useTrends.getState().showHome()}>热词</button>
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
            <button type="button" onClick={() => retry(failure.query)}>重试</button>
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
          : <TrendsHome onSearch={runQuery} />}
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
        <span>{result.demo ? '演示数据' : `数据来自 Google 趋势 · ${momentLabel(entry.at)} 查询`}</span>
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
        : groups.map(({ group, index }) => <TrendsRelatedGroup key={group.keyword} group={group} limit={LIST_LIMIT} titleIndex={multi ? index : undefined} onSearch={onSearch} />)}
    </section>
  )
}
