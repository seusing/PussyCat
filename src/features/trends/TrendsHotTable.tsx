import { useState, type ReactNode } from 'react'
import { keyStyle } from './TrendsChart'

/** size:横条按它的大小画;value:写在横条下面的数;more:后面几列。 */
export type HotRow = { term: string; size: number; value: string; more?: ReactNode[] }

/** 词表:词、横条加数值、再加别的列。横条以表里最大的为满;先列 pageSize 行,点一行看它的详情。 */
export function TrendsHotTable({ columns, rows, pageSize, onOpen }: {
  /** 列名;第一个同时是整张表的名字 */
  columns: readonly string[]
  rows: HotRow[]
  pageSize: number
  onOpen: (word: string) => void
}) {
  const [count, setCount] = useState(pageSize)
  const largest = Math.max(...rows.map((row) => row.size))

  return (
    <div className="trends-card trends-table-card" data-columns={columns.length}>
      <div className="trends-row trends-row-head" aria-hidden="true">
        {columns.map((column) => <span key={column}>{column}</span>)}
      </div>
      {rows.length === 0 && <p className="trends-muted">没有</p>}
      <ol aria-label={columns[0]}>
        {rows.slice(0, count).map((row, index) => (
          <li key={`${index} ${row.term}`}>
            <button type="button" className="trends-row" title={`看「${row.term}」的详情`} onClick={() => onOpen(row.term)}>
              <span className="trends-row-term">{row.term}</span>
              <span>
                <span className="trends-row-track">
                  <span className="trends-bar" style={{ ...keyStyle(0), width: `${(row.size / largest) * 100}%` }} />
                </span>
                {row.value}
              </span>
              {row.more?.map((cell, column) => <span key={columns[column + 2]}>{cell}</span>)}
            </button>
          </li>
        ))}
      </ol>
      {rows.length > count && (
        <button type="button" className="trends-more" onClick={() => setCount(count + pageSize)}>再看 {Math.min(pageSize, rows.length - count)} 个</button>
      )}
    </div>
  )
}

export const riseBadge = (text: string) => <span className="trends-badge">{text}</span>
