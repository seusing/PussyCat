import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { AnimatePresence } from 'motion/react'
import { PanelLeftClose, PanelLeftOpen, Search, SquarePen, X } from 'lucide-react'
import { AppAlert, type AppAlertTone } from '../../components/AppAlert'
import { AppNotificationPortal } from '../../components/AppNotificationPortal'
import { AppNotificationStack } from '../../components/AppNotificationStack'
import { ConfirmPopover } from '../../components/ConfirmPopover'
import { addInspirationItem } from '../inspiration/inspirationLibrary'
import { DotConversationMenu, type DotConversationAction } from './DotConversationMenu'
import { selectLiveConversationId, useDotChat, type DotConversation } from './dotChatStore'
import { dotConversationMarkdown } from './dotHistory'

/**
 * 一组行共用一块悬停高亮:鼠标在行间移动时,高亮滑过去而不是一行行闪。
 * 行用 data-row 标出;高亮的位置和高度直接写样式,不走 React 渲染。
 */
function GlideGroup({ children, className }: { children: ReactNode; className?: string }) {
  const highlightRef = useRef<HTMLSpanElement>(null)
  const move = (target: EventTarget | null) => {
    const highlight = highlightRef.current
    const row = target instanceof Element ? target.closest<HTMLElement>('[data-row]') : null
    if (!highlight) return
    if (!row || row.matches(':disabled')) {
      highlight.style.opacity = '0'
      return
    }
    highlight.style.transform = `translateY(${row.offsetTop}px)`
    highlight.style.height = `${row.offsetHeight}px`
    highlight.style.opacity = '1'
  }
  return (
    <div
      className={`dot-glide${className ? ` ${className}` : ''}`}
      onPointerOver={(event) => move(event.target)}
      onPointerLeave={() => move(null)}
    >
      <span ref={highlightRef} className="dot-glide-highlight" aria-hidden="true" />
      {children}
    </div>
  )
}

/** 就地改对话名字:回车或点别处保存,Esc 放弃。 */
function RenameField({ title, onDone }: { title: string; onDone: (title: string | null, viaKeyboard: boolean) => void }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const doneRef = useRef(false)
  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])
  const finish = (value: string | null, viaKeyboard: boolean) => {
    if (doneRef.current) return
    doneRef.current = true
    onDone(value, viaKeyboard)
  }
  return (
    <div className="dot-history-row is-renaming">
      <input
        ref={inputRef}
        className="dot-history-rename"
        defaultValue={title}
        maxLength={80}
        aria-label="对话名称"
        data-testid="dot-history-rename"
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter') {
            event.preventDefault()
            finish(event.currentTarget.value, true)
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            finish(null, true)
          }
        }}
        onBlur={(event) => finish(event.currentTarget.value, false)}
      />
    </div>
  )
}

type Toast = { id: number; tone: AppAlertTone; title: string; description?: string }

export type DotSidebarMode = 'open' | 'rail' | 'overlay'

/**
 * 点点的对话记录:新对话、搜索、按最近提问排的对话列表。
 * 宽屏时可收成一条图标栏;窄屏时默认是图标栏,展开后盖在对话上,选了对话就收回去。
 */
export function DotHistorySidebar({ narrow }: { narrow: boolean }) {
  const conversations = useDotChat((state) => state.conversations)
  const activeId = useDotChat((state) => state.activeId)
  const liveId = useDotChat(selectLiveConversationId)
  const history = useDotChat((state) => state.history)
  const newConversation = useDotChat((state) => state.newConversation)
  const openConversation = useDotChat((state) => state.openConversation)
  const retryHistory = useDotChat((state) => state.retryHistory)
  const renameConversation = useDotChat((state) => state.renameConversation)
  const deleteConversation = useDotChat((state) => state.deleteConversation)
  const [docked, setDocked] = useState(true)
  const [overlay, setOverlay] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; row: HTMLElement } | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [pendingDelete, setPendingDelete] = useState<{ id: string; row: HTMLElement } | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  const toastSequence = useRef(0)
  const searchRef = useRef<HTMLInputElement>(null)
  const asideRef = useRef<HTMLElement>(null)

  const mode: DotSidebarMode = narrow ? (overlay ? 'overlay' : 'rail') : (docked ? 'open' : 'rail')
  const expanded = mode !== 'rail'

  useEffect(() => { if (!narrow) setOverlay(false) }, [narrow])
  useEffect(() => { if (searchOpen) searchRef.current?.focus() }, [searchOpen])
  // 盖在对话上时,点外面收回去;右键菜单和删除确认开着时,点外面先只关它们
  const layerOpen = menu !== null || pendingDelete !== null
  useEffect(() => {
    if (mode !== 'overlay' || layerOpen) return
    const close = (event: PointerEvent) => {
      if (!asideRef.current?.contains(event.target as Node)) setOverlay(false)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [mode, layerOpen])

  const sorted = useMemo(() => [...conversations].sort((a, b) => b.updatedAt - a.updatedAt), [conversations])
  const needle = query.trim().toLowerCase()
  const visible = needle
    ? sorted.filter((conversation) => conversation.title.toLowerCase().includes(needle)
      || conversation.turns.some((turn) => turn.question.toLowerCase().includes(needle)))
    : sorted

  const closeSearch = () => {
    setSearchOpen(false)
    setQuery('')
  }
  const expand = () => (narrow ? setOverlay(true) : setDocked(true))
  const collapse = () => {
    closeSearch()
    if (narrow) setOverlay(false)
    else setDocked(false)
  }
  const pick = (run: () => void) => {
    run()
    if (narrow) setOverlay(false)
  }

  const focusRow = (id: string) => requestAnimationFrame(() => {
    asideRef.current?.querySelector<HTMLElement>(`[data-conversation-id="${id}"]`)?.focus({ preventScroll: true })
  })
  const showToast = (toast: Omit<Toast, 'id'>) => setToasts((current) => [{ id: ++toastSequence.current, ...toast }, ...current])
  const dismissToast = (id: number) => setToasts((current) => current.filter((toast) => toast.id !== id))

  const openMenu = (event: MouseEvent<HTMLButtonElement>, id: string) => {
    event.preventDefault()
    const row = event.currentTarget
    const rect = row.getBoundingClientRect()
    // 菜单键、Shift+F10 打开时没有鼠标位置,贴着这一行出现
    const keyboard = event.clientX === 0 && event.clientY === 0
    setMenu({ id, row, x: keyboard ? rect.left + 8 : event.clientX, y: keyboard ? rect.bottom : event.clientY })
  }
  const saveToLibrary = (conversation: DotConversation) => {
    const item = addInspirationItem({
      title: conversation.title,
      content: dotConversationMarkdown(conversation),
      kind: 'note',
      format: 'md',
      folderId: null,
    })
    showToast(item
      ? { tone: 'success', title: '已存入灵感库', description: item.title }
      : { tone: 'error', title: '没能存入灵感库', description: '灵感库还没有读取完成，请稍后重试' })
  }
  const runAction = (action: DotConversationAction) => {
    if (!menu) return
    const conversation = conversations.find((item) => item.id === menu.id)
    setMenu(null)
    if (!conversation) return
    if (action === 'rename') {
      setRenamingId(conversation.id)
    } else if (action === 'delete') {
      setPendingDelete({ id: conversation.id, row: menu.row })
    } else {
      saveToLibrary(conversation)
      focusRow(conversation.id)
    }
  }
  const finishRename = (id: string, title: string | null, viaKeyboard: boolean) => {
    setRenamingId(null)
    if (title !== null) renameConversation(id, title)
    if (viaKeyboard) focusRow(id)
  }

  return (
    <div className="dot-history-slot" data-mode={mode}>
      <aside ref={asideRef} className="dot-history" data-mode={mode} aria-label="点点对话记录" data-testid="dot-history">
        <div className="dot-history-top">
          {expanded
            ? (
              <button type="button" className="dot-history-icon" aria-label="收起对话记录" title="收起" onClick={collapse}>
                <PanelLeftClose size={17} aria-hidden="true" />
              </button>
            )
            : (
              <button type="button" className="dot-history-icon" aria-label="展开对话记录" title="展开对话记录" onClick={expand}>
                <PanelLeftOpen size={17} aria-hidden="true" />
              </button>
            )}
        </div>

        <GlideGroup>
          <button type="button" data-row className="dot-history-row" data-testid="dot-new-conversation" title="新对话"
            onClick={() => pick(newConversation)}>
            <SquarePen size={16} aria-hidden="true" />
            <span className="dot-history-copy">新对话</span>
          </button>
        </GlideGroup>

        <div className="dot-history-section" aria-hidden={!expanded}>
          <div className="dot-history-heading">
            <span className="dot-history-heading-label" data-hidden={searchOpen}>对话</span>
            <button type="button" className="dot-history-icon dot-history-search-trigger" aria-label="搜索对话" aria-expanded={searchOpen}
              tabIndex={expanded && !searchOpen ? 0 : -1} data-hidden={searchOpen} onClick={() => setSearchOpen(true)}>
              <Search size={15} aria-hidden="true" />
            </button>
            <div className="dot-history-search" data-open={searchOpen}>
              <Search size={14} aria-hidden="true" />
              <input
                ref={searchRef}
                value={query}
                tabIndex={searchOpen ? 0 : -1}
                placeholder="搜索对话"
                aria-label="搜索对话"
                data-testid="dot-history-search"
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Escape') closeSearch() }}
              />
              <button type="button" aria-label="关闭搜索" tabIndex={searchOpen ? 0 : -1} onClick={closeSearch}>
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          </div>

          <GlideGroup className="dot-history-list">
            {visible.map((conversation) => (conversation.id === renamingId
              ? (
                <RenameField
                  key={conversation.id}
                  title={conversation.title}
                  onDone={(title, viaKeyboard) => finishRename(conversation.id, title, viaKeyboard)}
                />
              )
              : (
                <button
                  key={conversation.id}
                  type="button"
                  data-row
                  data-conversation-id={conversation.id}
                  className={`dot-history-row${conversation.id === activeId ? ' is-active' : ''}${conversation.id === menu?.id ? ' is-menu' : ''}`}
                  data-testid={`dot-history-item-${conversation.id}`}
                  aria-current={conversation.id === activeId ? 'true' : undefined}
                  aria-haspopup="menu"
                  title={conversation.title}
                  tabIndex={expanded ? 0 : -1}
                  onClick={() => pick(() => openConversation(conversation.id))}
                  onContextMenu={expanded ? (event) => openMenu(event, conversation.id) : undefined}
                >
                  <span className="dot-history-copy">{conversation.title}</span>
                  {conversation.id === liveId && <span className="dot-history-live" title="点点正在回答" />}
                </button>
              )))}
          </GlideGroup>
          {needle && visible.length === 0 && <p className="dot-history-note">没有找到</p>}
          {history.phase === 'loading' && sorted.length === 0 && <p className="dot-history-note">读取中…</p>}
          {history.phase === 'error' && (
            <div className="dot-history-note is-error" role="alert">
              <span title={history.error}>对话记录没读出来</span>
              <button type="button" onClick={retryHistory}>重试</button>
            </div>
          )}
        </div>
      </aside>

      {menu && (
        <DotConversationMenu
          x={menu.x}
          y={menu.y}
          answering={menu.id === liveId}
          onAction={runAction}
          onClose={(backToRow) => {
            setMenu(null)
            if (backToRow) focusRow(menu.id)
          }}
        />
      )}
      <AnimatePresence>
        {pendingDelete && (
          <ConfirmPopover
            key="confirm"
            anchor={pendingDelete.row}
            title="删除这个对话？"
            body={['删除后无法恢复。']}
            confirmLabel="删除"
            onCancel={() => setPendingDelete(null)}
            onConfirm={() => {
              deleteConversation(pendingDelete.id)
              setPendingDelete(null)
            }}
          />
        )}
      </AnimatePresence>
      {toasts.length > 0 && (
        <AppNotificationPortal>
          <AppNotificationStack onOverflow={(count) => setToasts((current) => current.slice(0, Math.max(1, current.length - count)))}>
            {toasts.map((toast) => (
              <AppAlert
                key={toast.id}
                testId="dot-history-toast"
                className="dot-history-toast"
                tone={toast.tone}
                title={toast.title}
                description={toast.description}
                durationMs={3200}
                onExpire={() => dismissToast(toast.id)}
                onClose={() => dismissToast(toast.id)}
              />
            ))}
          </AppNotificationStack>
        </AppNotificationPortal>
      )}
    </div>
  )
}
