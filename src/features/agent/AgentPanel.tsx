import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { SendHorizontal, Square } from 'lucide-react'
import { AgentAnswer } from './AgentAnswer'
import { AgentHistorySidebar } from './AgentHistorySidebar'
import { AgentMaterialBar, AgentMaterialPicker } from './AgentMaterials'
import { selectLiveConversationId, useActiveMaterials, useActiveTurns, useAgent } from './agentStore'
import './AgentPanel.css'

// 面板窄于这个宽度时,对话记录收成图标栏,展开后盖在对话上
const NARROW_WIDTH = 760

function useNarrow(ref: RefObject<HTMLElement>): boolean {
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    const node = ref.current
    if (!node || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? 0
      if (width > 0) setNarrow(width < NARROW_WIDTH)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [ref])
  return narrow
}

/** 爪爪:拿视频解析的结果做二次分析。左边对话记录,中间对话;素材条和输入框贴底。 */
export function AgentPanel() {
  const turns = useActiveTurns()
  const materials = useActiveMaterials()
  const activeId = useAgent((state) => state.activeId)
  const busy = useAgent((state) => state.live !== null)
  const answeringHere = useAgent((state) => {
    const liveId = selectLiveConversationId(state)
    return liveId !== null && liveId === state.activeId
  })
  const ask = useAgent((state) => state.ask)
  const stop = useAgent((state) => state.stop)
  const regenerate = useAgent((state) => state.regenerate)
  const [draft, setDraft] = useState('')
  const layoutRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const pinnedRef = useRef(true)
  const narrow = useNarrow(layoutRef)
  const empty = turns.length === 0 && materials.length === 0

  // 换了对话就回到底部
  useEffect(() => {
    pinnedRef.current = true
  }, [activeId])
  // 跟着回答往下滚;用户往上翻看时不打扰
  useEffect(() => {
    const list = listRef.current
    if (list && pinnedRef.current) list.scrollTop = list.scrollHeight
  }, [turns, activeId])

  const askNow = (question: string) => {
    pinnedRef.current = true
    ask(question)
  }

  const submit = () => {
    const question = draft.trim()
    if (!question || busy) return
    askNow(question)
    setDraft('')
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      submit()
    }
  }

  return (
    <div ref={layoutRef} className="agent-layout" data-narrow={narrow || undefined}>
      <AgentHistorySidebar narrow={narrow} />
      <div className="agent-chat" data-testid="agent-chat">
        <div
          ref={listRef}
          className="agent-chat-list"
          data-testid="agent-chat-list"
          onScroll={(event) => {
            const list = event.currentTarget
            pinnedRef.current = list.scrollHeight - list.scrollTop - list.clientHeight < 48
          }}
        >
          {empty
            ? (
              <div className="agent-chat-empty" data-testid="agent-chat-empty">
                <p>挑几条解析结果，或贴小红书链接</p>
                <AgentMaterialPicker className="agent-chat-empty-add" testId="agent-empty-add" />
              </div>
            )
            : turns.map((turn, index) => (
              <AgentAnswer
                key={turn.id}
                turn={turn}
                isLast={index === turns.length - 1}
                busy={busy}
                onRegenerate={regenerate}
              />
            ))}
        </div>
        {!empty && <AgentMaterialBar materials={materials} busy={busy} onAsk={askNow} />}
        <form
          className="agent-chat-composer"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <textarea
            data-testid="agent-chat-input"
            aria-label="问爪爪"
            placeholder="问爪爪"
            rows={2}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
          />
          {answeringHere
            ? (
              <button type="button" className="agent-chat-stop" data-testid="agent-chat-stop" onClick={stop}>
                <Square size={13} aria-hidden="true" />停止
              </button>
            )
            : (
              <button
                type="submit"
                className="agent-chat-send"
                data-testid="agent-chat-send"
                disabled={!draft.trim() || busy}
                title={busy ? '爪爪正在回答另一个对话' : undefined}
              >
                <SendHorizontal size={14} aria-hidden="true" />发送
              </button>
            )}
        </form>
      </div>
    </div>
  )
}
