import { useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'

/**
 * 回答下方的卡片轮播(数据洞察、引用的笔记):一次一张,多张时用「‹ ›」翻页,换页时模糊淡入。
 * 没有标题时页头只有页码和翻页按钮;只有一张又没有标题时不出页头。
 */
export function DotCarousel({ label, title, testId, count, renderPage }: {
  /** 无障碍名称 */
  label: string
  title?: string
  testId: string
  count: number
  renderPage: (index: number) => ReactNode
}) {
  const [page, setPage] = useState(0)
  const current = Math.min(page, count - 1)
  const paged = count > 1
  const move = (step: -1 | 1) => setPage((current + step + count) % count)
  return (
    <section className="dot-carousel" aria-label={label} data-testid={testId}>
      {(title || paged) && (
        <header>
          {title && <span className="dot-carousel-title">{title}</span>}
          {paged && (
            <>
              <span className="dot-carousel-count">{current + 1}/{count}</span>
              <span className="dot-carousel-pager">
                <button type="button" aria-label="上一条" onClick={() => move(-1)}><ChevronLeft size={14} aria-hidden="true" /></button>
                <button type="button" aria-label="下一条" onClick={() => move(1)}><ChevronRight size={14} aria-hidden="true" /></button>
              </span>
            </>
          )}
        </header>
      )}
      <div className="dot-carousel-page" key={current}>
        {renderPage(current)}
      </div>
    </section>
  )
}
