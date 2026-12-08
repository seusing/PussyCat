/*!
 * 素材卡片。移植自 Beautiful UI 的 Context Cards —— https://www.beautifului.dev/#context-cards
 * Copyright (c) 2026 Shane Levine
 * MIT License(见 README 的「致谢」)
 *
 * 标题栏写素材名和笔记正文的字数,下面是笔记开头,底部一个小标签点了去视频解析看这条结果。
 * 新进来的卡片依次浮上来、标签稍后弹出,之后一直留着。
 * 和原版不同:宽了排成几列;回答里用到的素材用 [n] 编号代替标题前的图标;来源标签写点点速览或模型解析。
 */
import { useRef, type CSSProperties } from 'react'
import { ArrowUpRight } from 'lucide-react'
import type { VkAgentParser } from '../../host/vkClient'
import { useAppStore } from '../../store/appStore'
import type { AgentMaterialState } from './agentHistory'
import { useAgent } from './agentStore'

export type ContextCardItem = {
  jobId: string
  title: string
  parser: VkAgentParser
  /** 回答里的 [n];对话的素材还没交给模型,没有编号 */
  n?: number
  state?: AgentMaterialState
  error?: string
}

const PARSER = {
  dot: { badge: '点', label: '点点速览' },
  model: { badge: '模', label: '模型解析' },
} as const

/** 一批里第几张(决定浮上来的先后);已在的卡片保持原来的次序,后加进来的从 0 重新数。 */
function useStagger(keys: string[]): (key: string) => number {
  const known = useRef(new Map<string, number>())
  const present = new Set(keys)
  for (const key of known.current.keys()) {
    if (!present.has(key)) known.current.delete(key)
  }
  let fresh = 0
  for (const key of keys) {
    if (!known.current.has(key)) known.current.set(key, fresh++)
  }
  return (key) => known.current.get(key) ?? 0
}

function cardBody(item: ContextCardItem, excerpt: string | undefined) {
  if (item.state === 'parsing') return <p className="agent-context-body">解析中…</p>
  if (item.state === 'failed') return <p className="agent-context-body is-failed">{item.error || '解析没有完成'}</p>
  return excerpt ? <p className="agent-context-body">{excerpt}</p> : null
}

export function AgentContextCards({ label, items, testId }: {
  label: string
  items: ContextCardItem[]
  testId?: string
}) {
  const details = useAgent((state) => state.materialDetails)
  const stagger = useStagger(items.map((item) => item.jobId))

  return (
    <section className="agent-context" aria-label={label} data-testid={testId}>
      <div className="agent-context-head" aria-hidden="true">
        <span className="agent-context-label">{label}</span>
        <span className="agent-context-count">{items.length}</span>
      </div>
      <ul className="agent-context-list">
        {items.map((item) => {
          const detail = item.state === 'parsing' || item.state === 'failed' ? undefined : details[item.jobId]
          const parser = PARSER[item.parser]
          const title = item.title || item.jobId
          return (
            <li
              key={item.jobId}
              className="agent-context-card"
              data-testid="agent-context-card"
              style={{ '--stagger': stagger(item.jobId) } as CSSProperties}
            >
              <div className="agent-context-bar">
                <span className="agent-context-title" title={title}>
                  {item.n
                    ? <span className="agent-context-n" aria-label={`素材 ${item.n}`}>{item.n}</span>
                    : (
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
                        <path d="M4 6h16M4 12h16M4 18h10" />
                      </svg>
                    )}
                  <span className="agent-context-name">{title}</span>
                </span>
                {detail?.chars != null && (
                  <span className="agent-context-chars">{detail.chars.toLocaleString('zh-CN')} 字</span>
                )}
              </div>
              {cardBody(item, detail?.excerpt)}
              <div className="agent-context-foot">
                <button
                  type="button"
                  className="agent-context-chip"
                  title="在视频解析里看"
                  aria-label={`在视频解析里看 ${title}`}
                  onClick={() => useAppStore.getState().focusVkJob(item.jobId)}
                >
                  <span className="agent-context-badge" data-parser={item.parser} aria-hidden="true">{parser.badge}</span>
                  {parser.label}
                  <ArrowUpRight size={11} strokeWidth={2.5} aria-hidden="true" />
                </button>
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
