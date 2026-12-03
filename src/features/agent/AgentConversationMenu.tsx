import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Lightbulb, PencilLine, Trash2 } from 'lucide-react'
import { useGlassMenuSurface } from '../../components/GlassMenu'

export type AgentConversationAction = 'rename' | 'save' | 'delete'

const MARGIN = 8

/**
 * 对话记录里一行的右键菜单:出现在鼠标处(用键盘打开时在那一行下面),碰到窗口边就往回收。
 * 点外面、滚动、窗口失焦都会关掉;Esc 关掉时焦点回到那一行。
 */
export function AgentConversationMenu({ x, y, answering, onAction, onClose }: {
  x: number
  y: number
  /** 爪爪正在回答这个对话:先不能存、不能删 */
  answering: boolean
  onAction: (action: AgentConversationAction) => void
  /** backToRow:把焦点还给那一行(键盘关掉时) */
  onClose: (backToRow: boolean) => void
}) {
  const menuRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  useGlassMenuSurface(menuRef, true)

  useLayoutEffect(() => {
    const menu = menuRef.current
    if (!menu) return
    const { width, height } = menu.getBoundingClientRect()
    setPosition({
      left: Math.max(MARGIN, Math.min(x, window.innerWidth - MARGIN - width)),
      top: y + height > window.innerHeight - MARGIN ? Math.max(MARGIN, y - height) : y,
    })
  }, [x, y])

  const placed = position !== null
  useEffect(() => {
    if (placed) menuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
  }, [placed])

  useEffect(() => {
    const dismiss = () => onCloseRef.current(false)
    const onPointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) dismiss()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('scroll', dismiss, true)
    window.addEventListener('resize', dismiss)
    window.addEventListener('blur', dismiss)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('scroll', dismiss, true)
      window.removeEventListener('resize', dismiss)
      window.removeEventListener('blur', dismiss)
    }
  }, [])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault()
      event.stopPropagation()
      onClose(true)
      return
    }
    const items = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])]
    const index = items.findIndex((item) => item === document.activeElement)
    let next: number
    if (event.key === 'ArrowDown') next = (index + 1) % items.length
    else if (event.key === 'ArrowUp') next = (index - 1 + items.length) % items.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = items.length - 1
    else return
    event.preventDefault()
    items[next]?.focus({ preventScroll: true })
  }

  const item = (action: AgentConversationAction, icon: ReactNode, label: string, disabled = false) => (
    <button
      type="button"
      role="menuitem"
      className={`glass-menu-option${action === 'delete' ? ' is-danger' : ''}`}
      data-testid={`agent-conversation-${action}`}
      disabled={disabled}
      title={disabled ? '爪爪还在回答这个对话' : undefined}
      onClick={() => onAction(action)}
    >
      {icon}
      <span>{label}</span>
    </button>
  )

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label="对话操作"
      className="glass-menu-surface agent-conversation-menu"
      data-testid="agent-conversation-menu"
      style={position ? { ...position, visibility: 'visible' } : { left: 0, top: 0, visibility: 'hidden' }}
      onKeyDown={onKeyDown}
      onContextMenu={(event) => event.preventDefault()}
    >
      <div className="glass-menu-content">
        {item('rename', <PencilLine size={14} aria-hidden="true" />, '重命名')}
        {item('save', <Lightbulb size={14} aria-hidden="true" />, '存入灵感库', answering)}
        <div role="separator" className="agent-conversation-menu-separator" />
        {item('delete', <Trash2 size={14} aria-hidden="true" />, '删除', answering)}
      </div>
    </div>,
    document.body,
  )
}
