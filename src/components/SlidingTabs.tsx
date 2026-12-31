// 滑动标签页:选中的药丸滑到点的那一项,宽度跟着变。做法和数值来自 Transitions.dev 的 Tabs sliding(https://transitions.dev)。
import { useCallback, useLayoutEffect, useRef, type KeyboardEvent } from 'react'
import './SlidingTabs.css'

export function SlidingTabs<T extends string>({ label, tabs, value, onChange }: {
  label: string
  tabs: ReadonlyArray<{ value: T; label: string }>
  value: T
  /** 点已经选中的那一项也会触发 */
  onChange: (value: T) => void
}) {
  const listRef = useRef<HTMLDivElement>(null)
  const pillRef = useRef<HTMLSpanElement>(null)
  const placed = useRef(false)

  const place = useCallback((animated: boolean) => {
    const pill = pillRef.current
    const tab = listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (!pill || !tab) return
    if (!animated) pill.style.transition = 'none'
    pill.style.transform = `translateX(${tab.offsetLeft}px)`
    pill.style.width = `${tab.offsetWidth}px`
    if (!animated) {
      void pill.offsetWidth
      pill.style.transition = ''
    }
  }, [])

  useLayoutEffect(() => {
    place(placed.current)
    placed.current = true
  }, [place, value])

  // 字体加载完、窗口缩放时标签的宽度会变,药丸直接跟上
  useLayoutEffect(() => {
    if (!listRef.current || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => place(false))
    observer.observe(listRef.current)
    return () => observer.disconnect()
  }, [place])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    event.preventDefault()
    const next = (tabs.findIndex((tab) => tab.value === value) + step + tabs.length) % tabs.length
    onChange(tabs[next].value)
    listRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next].focus()
  }

  return (
    <div ref={listRef} className="sliding-tabs" role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      <span ref={pillRef} className="sliding-tabs-pill" aria-hidden="true" />
      {tabs.map((tab) => (
        <button
          key={tab.value}
          type="button"
          role="tab"
          className="sliding-tabs-tab"
          aria-selected={tab.value === value}
          tabIndex={tab.value === value ? 0 : -1}
          onClick={() => onChange(tab.value)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  )
}
