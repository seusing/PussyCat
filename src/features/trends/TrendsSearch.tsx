import { useEffect, useMemo, useRef, useState, type FocusEvent, type FormEvent } from 'react'
import { ArrowRight, Search } from 'lucide-react'
import { InlineLoader } from 'generative-loaders'
import { OrbitList, type OrbitListHandle } from '../../components/OrbitList'
import { useWantedCharts } from './chartsStore'
import { ChartNotices, FailureRow } from './TrendsNotices'
import { useHotWords } from './hotWords'
import { formatRise, formatVolume } from './trendsFormat'
import { DEFAULT_PROPERTY, MAX_KEYWORDS, parseKeywords, queryLabel, type TrendsQuery } from './trendsProtocol'
import { useTrends } from './trendsStore'

/** 转盘上放这么多个词 */
const WHEEL_WORDS = 50

/** 「搜索」:热词在转盘上滚,换一份榜就摇一次;点中间那一行,在原地输入要查的词。 */
export function TrendsSearch({ active }: { active: boolean }) {
  const { geo, time } = useTrends((state) => state.home)
  const recent = useTrends((state) => state.recent)
  const hot = useHotWords(active)
  useWantedCharts(hot.pieces, active)
  const { words, lists, at } = hot
  const items = useMemo(() => {
    if (!lists) return words.slice(0, WHEEL_WORDS).map(({ term, volume }) => ({ id: term, label: term, meta: formatVolume(volume) }))
    // 2004 年至今没有更早的一段可比,没有上升的词
    return lists.rising.length
      ? lists.rising.slice(0, WHEEL_WORDS).map(({ query, change }) => ({ id: query, label: query, meta: formatRise(change) }))
      : lists.top.slice(0, WHEEL_WORDS).map(({ query, value }) => ({ id: query, label: query, meta: String(value) }))
  }, [words, lists])

  const wheelRef = useRef<OrbitListHandle>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const openerRef = useRef<HTMLButtonElement>(null)
  // 点开时填进去的词;null 是没在搜,转盘自己转
  const [picked, setPicked] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [notice, setNotice] = useState('')
  const searching = picked !== null
  // 一个热词都没有时,搜索框一直开着
  const open = searching || items.length === 0

  useEffect(() => {
    if (!searching) return
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [searching])

  const start = () => {
    const word = items[wheelRef.current?.settle() ?? 0]?.label ?? ''
    setPicked(word)
    setText(word)
    setNotice('')
  }
  const close = () => {
    setPicked(null)
    setText('')
    setNotice('')
  }
  const show = (query: TrendsQuery) => {
    close()
    useTrends.getState().open(query)
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const keywords = parseKeywords(text)
    if (keywords.length > MAX_KEYWORDS) setNotice(`最多比较 ${MAX_KEYWORDS} 个词`)
    else if (keywords.length) show({ keywords, geo, time: hot.curveTime, property: DEFAULT_PROPERTY })
  }
  const onBlur = (event: FocusEvent<HTMLFormElement>) => {
    // 改过的内容留着,去换个地区再回来还在
    if (!event.currentTarget.contains(event.relatedTarget) && (text === picked || !text.trim())) close()
  }

  const status = hot.failure
    ? <FailureRow text={hot.failure} onRetry={hot.refresh} />
    : items.length > 0 ? null
      : hot.source.kind === 'none' ? <p className="trends-muted">这个地区没有最近几天的热词，换成过去 7 天或更早的时间</p>
        : hot.loading ? <div className="trends-status" role="status"><InlineLoader variant="spark" size={16} />正在取热词…</div>
          : hot.at !== undefined && <p className="trends-muted">这段时间没有热词</p>

  return (
    <div className="trends-search">
      <div className="trends-wheel">
        <OrbitList
          ref={wheelRef}
          label="热词"
          items={items}
          rollKey={`${geo} ${time} ${at}`}
          rollLabel="摇一个词"
          autoPlay={active}
          still={open}
        >
          <form
            className="trends-search-box"
            role="search"
            onSubmit={submit}
            onBlur={onBlur}
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || !searching) return
              close()
              requestAnimationFrame(() => openerRef.current?.focus())
            }}
          >
            {open
              ? (
                <>
                  <input
                    ref={inputRef}
                    className="trends-search-input"
                    aria-label="关键词"
                    placeholder="输入关键词，多个用逗号隔开"
                    value={text}
                    onFocus={() => setPicked((current) => current ?? '')}
                    onChange={(event) => {
                      setText(event.target.value)
                      setNotice('')
                    }}
                  />
                  <button type="submit" className="trends-search-submit" aria-label="查询" title="查询"><ArrowRight size={20} aria-hidden="true" /></button>
                  <div className="trends-search-below">
                    {notice && <p className="trends-notice" role="alert">{notice}</p>}
                    {searching && recent.length > 0 && (
                      <div className="trends-recent" role="group" aria-label="最近">
                        <span className="trends-recent-label">最近</span>
                        {recent.map((query) => {
                          const label = queryLabel(query, { geo, time: hot.curveTime })
                          return <button key={label} type="button" className="trends-chip" title={label} onClick={() => show(query)}>{label}</button>
                        })}
                      </div>
                    )}
                    {items.length === 0 && status}
                    {items.length === 0 && <ChartNotices />}
                  </div>
                </>
              )
              : (
                <button ref={openerRef} type="button" className="trends-search-open" aria-label="搜索关键词" onClick={start}>
                  <Search size={20} aria-hidden="true" />
                </button>
              )}
          </form>
        </OrbitList>
      </div>
      {items.length > 0 && status}
      {items.length > 0 && <ChartNotices />}
    </div>
  )
}
