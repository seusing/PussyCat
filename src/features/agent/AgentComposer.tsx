import { useRef, useState, type KeyboardEvent } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { ArrowUp, Square } from 'lucide-react'
import { AppMascot } from '../../components/mascot/AppMascot'
import { AgentModelPicker } from './AgentModelPicker'

type Flight = { id: number; text: string }

const SWAP = { duration: 0.16, ease: [0.23, 1, 0.32, 1] as [number, number, number, number] }

/**
 * 爪爪的输入框(外观参照 Rare UI 的 AI Prompt Box):大圆角,文字长到 192px 再滚动;
 * 左下是模型选择器,右下是会动的爪爪和圆形发送键,回答这段对话时发送键换成带光圈的停止键。
 * 发送时文字从框里往上飘走。
 */
export function AgentComposer({ busy, answering, onSend, onStop }: {
  /** 爪爪正在回答(这段或别的对话) */
  busy: boolean
  /** 正在回答的就是这段对话 */
  answering: boolean
  onSend: (question: string) => void
  onStop: () => void
}) {
  const reduceMotion = useReducedMotion()
  const [draft, setDraft] = useState('')
  const [flights, setFlights] = useState<Flight[]>([])
  const nextFlight = useRef(0)

  const submit = () => {
    const question = draft.trim()
    if (!question || busy) return
    onSend(question)
    if (!reduceMotion) {
      nextFlight.current += 1
      setFlights((current) => [...current, { id: nextFlight.current, text: draft }])
    }
    setDraft('')
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      submit()
    }
  }

  return (
    <form
      className="agent-composer"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <div className="agent-composer-field" data-flying={flights.length > 0 || undefined}>
        <textarea
          data-testid="agent-chat-input"
          aria-label="问爪爪"
          placeholder="问爪爪"
          rows={1}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
        />
        {flights.map((flight) => (
          <motion.div
            key={flight.id}
            aria-hidden="true"
            className="agent-composer-flight"
            data-testid="agent-composer-flight"
            initial={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
            animate={{ opacity: 0, y: -28, filter: 'blur(4px)' }}
            transition={{ duration: 0.45, ease: [0.23, 1, 0.32, 1] }}
            onAnimationComplete={() => setFlights((current) => current.filter((item) => item.id !== flight.id))}
          >
            {flight.text}
          </motion.div>
        ))}
      </div>
      <div className="agent-composer-bar">
        <AgentModelPicker />
        <AppMascot size={26} className="agent-composer-mascot" testId="agent-composer-mascot" />
        <AnimatePresence mode="popLayout" initial={false}>
          {answering
            ? (
              <motion.button
                key="stop"
                type="button"
                className="agent-composer-button agent-composer-stop"
                data-testid="agent-chat-stop"
                aria-label="停止"
                title="停止"
                initial={{ opacity: 0, scale: 0.6 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.6 }}
                transition={reduceMotion ? { duration: 0 } : SWAP}
                onClick={onStop}
              >
                <Square size={12} fill="currentColor" aria-hidden="true" />
              </motion.button>
            )
            : (
              <motion.button
                key="send"
                type="submit"
                className="agent-composer-button agent-composer-send"
                data-testid="agent-chat-send"
                aria-label="发送"
                disabled={!draft.trim() || busy}
                title={busy ? '爪爪正在回答另一个对话' : undefined}
                initial={{ opacity: 0, scale: 0.6 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.6 }}
                transition={reduceMotion ? { duration: 0 } : SWAP}
              >
                <ArrowUp size={16} strokeWidth={2.25} aria-hidden="true" />
              </motion.button>
            )}
        </AnimatePresence>
      </div>
    </form>
  )
}
