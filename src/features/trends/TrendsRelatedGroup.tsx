import { useState } from 'react'
import { keyStyle } from './TrendsChart'
import { formatRise } from './trendsFormat'
import type { TrendsRelated, TrendsRelatedItem } from './trendsProtocol'

/** 「上升」「热门」两栏词;每栏先列 limit 条,点一条就用它查。 */
export function TrendsRelatedGroup({ group, limit, titleIndex, onSearch }: {
  group: TrendsRelated
  limit: number
  /** 比较多个词时,这一组是第几个词的:写出这个词并标上它的颜色 */
  titleIndex?: number
  onSearch: (word: string) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const longest = Math.max(group.rising.length, group.top.length)
  const column = (label: string, items: TrendsRelatedItem[], valueOf: (item: TrendsRelatedItem) => string) => (
    <div className="trends-related-column">
      <h3>{label}</h3>
      {items.length === 0
        ? <p className="trends-muted">没有</p>
        : (
          <ol>
            {(expanded ? items : items.slice(0, limit)).map((item, position) => (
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
      {titleIndex !== undefined && (
        <h3 className="trends-related-title"><i className="trends-line-key" style={keyStyle(titleIndex)} aria-hidden="true" />{group.keyword}</h3>
      )}
      <div className="trends-related-columns">
        {column('上升', group.rising, (item) => formatRise(item.change))}
        {column('热门', group.top, (item) => String(item.value))}
      </div>
      {longest > limit && (
        <button type="button" className="trends-more" onClick={() => setExpanded(!expanded)}>
          {expanded ? '收起' : `全部 ${longest} 条`}
        </button>
      )}
    </div>
  )
}
