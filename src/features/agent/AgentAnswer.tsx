import { useMemo } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { PluggableList } from 'unified'
import { RotateCcw } from 'lucide'
import { CopyButton } from '../../components/CopyButton'
import { IconActionButton } from '../../components/IconActionButton'
import { useAppStore } from '../../store/appStore'
import { AgentContextCards } from './AgentContextCards'
import type { AgentTurn, AgentTurnMaterial } from './agentHistory'
import { balanceStreamingMarkdown, rehypeStreamingWords } from './streamingMarkdown'
import { useTypewriter } from './useTypewriter'

type MdNode = { type: string; value?: string; url?: string; children?: MdNode[] }

const REF_HREF = '#agent-ref-'
const REF_PATTERN = /\[(\d{1,3})\]/g

/** 回答里的 [1]、[1][3] 换成链接节点,渲染时变成引用标签。代码不是 text 节点,不受影响。 */
function remarkCitations() {
  const walk = (node: MdNode) => {
    if (!node.children || node.type === 'link') return
    node.children = node.children.flatMap((child) => {
      if (child.type !== 'text' || !child.value) {
        walk(child)
        return [child]
      }
      const parts: MdNode[] = []
      let last = 0
      for (const match of child.value.matchAll(REF_PATTERN)) {
        const index = match.index ?? 0
        if (index > last) parts.push({ type: 'text', value: child.value.slice(last, index) })
        parts.push({ type: 'link', url: `${REF_HREF}${match[1]}`, children: [{ type: 'text', value: match[0] }] })
        last = index + match[0].length
      }
      if (parts.length === 0) return [child]
      if (last < child.value.length) parts.push({ type: 'text', value: child.value.slice(last) })
      return parts
    })
  }
  return (tree: MdNode) => walk(tree)
}

const REMARK_PLUGINS: PluggableList = [remarkGfm, remarkCitations]
const STREAMING_REHYPE_PLUGINS: PluggableList = [[rehypeStreamingWords, { caret: true }]]

// 3×3 像素格,一道 V 形波从左往右推;周期比一趟扫过短,所以总有两道波在走
const WAVE_DELAYS = Array.from({ length: 9 }, (_, index) => {
  const row = Math.floor(index / 3)
  const column = index % 3
  return (column + Math.abs(row - 1)) * 90
})

function PixelGrid() {
  return (
    <span className="agent-pixels" aria-hidden="true">
      {WAVE_DELAYS.map((delay, index) => <span key={index} style={{ animationDelay: `${delay}ms` }} />)}
    </span>
  )
}

// 引用标签点了去视频解析看那条结果;其他链接 target="_blank",桌面壳里由 lib/externalLinks 交给系统浏览器
function markdownComponents(materials: AgentTurnMaterial[]): Components {
  return {
    a: ({ href, children }) => {
      if (href?.startsWith(REF_HREF)) {
        const n = Number(href.slice(REF_HREF.length))
        const material = materials.find((item) => item.n === n)
        if (!material) return <>{children}</>
        return (
          <button
            type="button"
            className="agent-ref"
            title={material.title || material.url}
            aria-label={`素材 ${n}：${material.title || material.url}`}
            onClick={() => useAppStore.getState().focusVkJob(material.jobId)}
          >
            {n}
          </button>
        )
      }
      return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
    },
  }
}

function costLabel(costCny: number | null): string {
  if (!costCny || costCny <= 0) return ''
  return costCny < 0.01 ? '<¥0.01' : `¥${costCny.toFixed(2)}`
}

export function AgentAnswer({ turn, found = [], isLast, busy, onRegenerate }: {
  turn: AgentTurn
  /** 这一问用到、但不在对话素材里的素材(没挑素材时引擎自己找的,或后来移除的) */
  found?: AgentTurnMaterial[]
  isLast: boolean
  /** 爪爪正在回答(这一问或别的对话里的一问) */
  busy: boolean
  onRegenerate: () => void
}) {
  const live = turn.state === 'parsing' || turn.state === 'running'
  const shown = useTypewriter(turn.answer, live, turn.state === 'stopped' || turn.state === 'error')
  const components = useMemo(() => markdownComponents(turn.materials), [turn.materials])
  const markdown = live ? balanceStreamingMarkdown(shown) : shown
  const cost = costLabel(turn.costCny)

  return (
    <article className="agent-turn" data-testid="agent-turn" data-state={turn.state}>
      <div className="agent-turn-ask">
        <div className="agent-turn-question">{turn.question}</div>
        {/* 自己发的问题也能复制:鼠标移上来(或键盘移到这里)时才露出,平时不占眼 */}
        <div className="agent-turn-ask-actions">
          <CopyButton label="复制问题" getText={() => turn.question} testid="agent-copy-question" />
        </div>
      </div>
      {found.length > 0 && <AgentContextCards label="用到的素材" items={found} testId="agent-turn-context" />}
      <div className="agent-turn-answer">
        {live && !turn.answer && (
          <div className="agent-thinking" role="status" data-testid="agent-thinking">
            <PixelGrid />
            <span className="agent-shimmer">{turn.step || '爪爪正在想'}</span>
          </div>
        )}
        {markdown && (
          <div className="agent-turn-markdown" data-testid="agent-answer" data-streaming={live || undefined}>
            <Markdown
              remarkPlugins={REMARK_PLUGINS}
              rehypePlugins={live ? STREAMING_REHYPE_PLUGINS : undefined}
              components={components}
              skipHtml
            >
              {markdown}
            </Markdown>
          </div>
        )}
        {turn.otherLinks.length > 0 && (
          <p className="agent-turn-note" title={turn.otherLinks.join('\n')} data-testid="agent-other-links">
            {turn.otherLinks.length} 条链接不是小红书的，先在视频解析里解析，再加成素材
          </p>
        )}
        {turn.skipped.length > 0 && (
          <p className="agent-turn-note" title={turn.skipped.map((item) => `${item.title}：${item.reason}`).join('\n')}>
            {turn.skipped.length} 条素材没用上
          </p>
        )}
        {turn.state === 'stopped' && <span className="agent-turn-flag" data-testid="agent-stopped">已停止</span>}
        {turn.state === 'error' && <p className="agent-turn-error" role="alert">{turn.error}</p>}
        {!live && (turn.answer || isLast) && (
          <div className="agent-turn-actions">
            {turn.answer && <CopyButton label="复制回答" getText={() => turn.answer} testid="agent-copy" />}
            {isLast && (
              <IconActionButton icon={RotateCcw} label="重新生成" data-testid="agent-regenerate" disabled={busy} onClick={onRegenerate} />
            )}
            {cost && <span className="agent-turn-cost" data-testid="agent-cost">{cost}</span>}
          </div>
        )}
      </div>
    </article>
  )
}
