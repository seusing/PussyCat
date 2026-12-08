import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, animate, motion, useReducedMotion, type AnimationPlaybackControls } from 'motion/react'
import { Plus, Search, X } from 'lucide-react'
import { menuStyle, positionBeside, positionOver, useGlassMenuSurface, usePortalMenu } from '../../components/GlassMenu'
import { SpringCheck } from '../../components/SpringCheck'
import { growFrom, shrinkInto } from '../../components/originAware'
import { fetchVkAgentMaterials, type VkAgentMaterial, type VkAgentParser } from '../../host/vkClient'
import { useAppStore } from '../../store/appStore'
import { vkErrorText } from '../vk/vkErrors'
import type { AgentMaterial } from './agentHistory'
import { AGENT_ACTIONS, MAX_AGENT_MATERIALS, useActiveMaterials, useAgent } from './agentStore'

const SEARCH_DEBOUNCE_MS = 250
const PREVIEW_DELAY_MS = 250

function ParserMark({ parser }: { parser: VkAgentParser }) {
  return <span className="agent-parser" data-parser={parser}>{parser === 'dot' ? '点点' : '模型'}</span>
}

function MaterialTag({ material, onRemove }: { material: AgentMaterial; onRemove: () => void }) {
  return (
    <span
      className="agent-material"
      data-state={material.state}
      data-testid="agent-material"
      title={material.state === 'failed' ? material.error : material.title}
    >
      <span className="agent-material-title">{material.title}</span>
      <ParserMark parser={material.parser} />
      {material.state === 'parsing' && <span className="agent-material-state">解析中</span>}
      {material.state === 'failed' && <span className="agent-material-state is-failed">解析失败</span>}
      <button type="button" className="agent-material-remove" aria-label={`移除 ${material.title}`} onClick={onRemove}>
        <X size={12} aria-hidden="true" />
      </button>
    </span>
  )
}

/** 输入框上方:这段对话的素材、添加素材,以及按素材数给出的动作。 */
export function AgentMaterialBar({ materials, busy, onAsk }: {
  materials: AgentMaterial[]
  /** 爪爪正在回答(这段或别的对话) */
  busy: boolean
  onAsk: (question: string) => void
}) {
  const removeMaterial = useAgent((state) => state.removeMaterial)
  const usable = materials.filter((item) => item.state !== 'failed').length
  const actions = AGENT_ACTIONS.filter((action) => usable >= action.minMaterials)
  return (
    <div className="agent-materials" data-testid="agent-materials">
      <div className="agent-material-list">
        {materials.map((material) => (
          <MaterialTag key={material.jobId} material={material} onRemove={() => removeMaterial(material.jobId)} />
        ))}
        <AgentMaterialPicker className="agent-material-add" testId="agent-material-add" />
      </div>
      {actions.length > 0 && (
        <div className="agent-material-actions">
          {actions.map((action) => (
            <button key={action.key} type="button" data-testid={`agent-action-${action.key}`} disabled={busy} onClick={() => onAsk(action.question)}>
              {action.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

type PickerPhase = 'closed' | 'open' | 'closing'

/**
 * 「添加素材」按钮和从它里面展开的选择框。replacedOnAdd:加了素材后这个按钮会跟着所在的地方一起消失
 * (新对话的空状态),选择框没有地方可收,就地淡出。
 */
export function AgentMaterialPicker({ className, testId, replacedOnAdd = false }: {
  className?: string
  testId?: string
  replacedOnAdd?: boolean
}) {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [phase, setPhase] = useState<PickerPhase>('closed')
  const shown = useAppStore((state) => state.activeModule === 'agent')
  const loadRecentMaterials = useAgent((state) => state.loadRecentMaterials)
  const close = useCallback((refocus: boolean) => {
    setPhase((current) => (current === 'open' ? 'closing' : current))
    if (refocus) triggerRef.current?.focus()
  }, [])
  const closed = useCallback(() => setPhase('closed'), [])
  // 选择框打开前就把最近的结果取好(切到爪爪页、指针移到按钮上时),一出来就是最终大小
  const warm = useCallback(() => {
    loadRecentMaterials().catch(() => {})
  }, [loadRecentMaterials])
  useEffect(() => {
    if (shown) warm()
  }, [shown, warm])
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={className}
        data-testid={testId}
        data-unfolded={phase === 'open' || undefined}
        aria-haspopup="dialog"
        aria-expanded={phase === 'open'}
        onPointerEnter={warm}
        onFocus={warm}
        onClick={() => {
          if (phase === 'open') close(false)
          else if (phase === 'closed') setPhase('open')
        }}
      >
        <Plus size={14} aria-hidden="true" />
        添加素材
      </button>
      {phase !== 'closed' && (
        <PickerPanel
          triggerRef={triggerRef}
          closing={phase === 'closing'}
          replacedOnAdd={replacedOnAdd}
          onClose={close}
          onClosed={closed}
        />
      )}
    </>
  )
}

type Listing = { items: VkAgentMaterial[]; error: string }

/** 正在预览的一行和它在选择框里的元素(卡片顶端与它对齐)。 */
type Preview = { item: VkAgentMaterial; anchor: HTMLElement }

/** 选择框里一行的预览:完整标题、摘要,不能勾选时写原因。放在选择框旁边,只用来看,不接收鼠标。 */
function MaterialPreview({ id, preview, reason, panelRef }: {
  id: string
  preview: Preview | null
  reason: string
  panelRef: RefObject<HTMLDivElement>
}) {
  const reduceMotion = useReducedMotion()
  const cardRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null)
  useGlassMenuSurface(cardRef, preview !== null)

  const anchor = preview?.anchor ?? null
  useLayoutEffect(() => {
    if (!anchor) return undefined
    const place = () => {
      if (panelRef.current && cardRef.current) setPosition(positionBeside(anchor, panelRef.current, cardRef.current))
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [anchor, panelRef])

  const style: CSSProperties = position ? { top: position.top, left: position.left } : { top: 0, left: 0, visibility: 'hidden' }
  return createPortal(
    <AnimatePresence>
      {preview && (
        <motion.div
          ref={cardRef}
          key="agent-material-preview"
          id={id}
          role="tooltip"
          className="agent-preview glass-menu-surface glass-menu-effect"
          style={style}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 4 }}
          transition={{ duration: reduceMotion ? 0 : 0.14 }}
        >
          <div className="glass-menu-content agent-preview-body">
            <strong className="agent-preview-title">{preview.item.title || preview.item.url}</strong>
            {preview.item.excerpt && <p className="agent-preview-excerpt">{preview.item.excerpt}</p>}
            {reason && <p className="agent-preview-reason">{reason}</p>}
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  )
}

/** 搜索已完成的解析结果,多选后加进正在看的对话;已在对话里的勾上且不能改。 */
function PickerPanel({ triggerRef, closing, replacedOnAdd, onClose, onClosed }: {
  triggerRef: RefObject<HTMLButtonElement>
  /** 正在收回按钮里;收完调 onClosed */
  closing: boolean
  replacedOnAdd: boolean
  onClose: (refocus: boolean) => void
  onClosed: () => void
}) {
  const reduceMotion = useReducedMotion()
  const panelRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const motionRef = useRef<AnimationPlaybackControls[]>([])
  const [leaving, setLeaving] = useState(false)
  const previewId = useId()
  const previewTimer = useRef<number | null>(null)
  const baseUrl = useAgent((state) => state.baseUrl)
  const addMaterials = useAgent((state) => state.addMaterials)
  const rememberMaterialDetails = useAgent((state) => state.rememberMaterialDetails)
  const loadRecentMaterials = useAgent((state) => state.loadRecentMaterials)
  const existing = useActiveMaterials()
  const [query, setQuery] = useState('')
  // 先摆上取好的最近结果,取到新的再换
  const [listing, setListing] = useState<Listing | null>(() => {
    const recent = useAgent.getState().recentMaterials
    return recent ? { items: recent, error: '' } : null
  })
  const [picked, setPicked] = useState<VkAgentMaterial[]>([])
  const [preview, setPreview] = useState<Preview | null>(null)
  const dismiss = useCallback(() => onClose(false), [onClose])
  const position = usePortalMenu(true, triggerRef, panelRef, dismiss, `${listing?.items.length ?? -1}:${listing?.error ?? ''}`, positionOver)

  const placed = position !== null
  const stopMotion = () => {
    motionRef.current.forEach((control) => control.stop())
    motionRef.current = []
  }
  useEffect(() => stopMotion, [])

  // 放好位置就连同内容一起从按钮里长出来,按钮同时淡出
  useLayoutEffect(() => {
    const panel = panelRef.current
    const trigger = triggerRef.current
    if (!placed || !panel) return
    inputRef.current?.focus({ preventScroll: true })
    if (!reduceMotion && trigger) motionRef.current = growFrom(panel, trigger)
  }, [placed, reduceMotion, triggerRef])

  // 收起:缩回按钮里;按钮已经不在了就就地淡出
  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!closing) return
    stopMotion()
    const trigger = triggerRef.current
    if (reduceMotion || !panel) {
      onClosed()
      return
    }
    const controls = trigger?.isConnected ? shrinkInto(panel, trigger) : [animate(panel, { opacity: 0 }, { duration: 0.15 })]
    motionRef.current = controls
    void Promise.all(controls.map((control) => control.finished)).then(() => {
      if (motionRef.current === controls) onClosed()
    })
  }, [closing, reduceMotion, triggerRef, onClosed])

  // 打开就列最近完成的;输入停下来 250ms 再按关键词搜
  const needle = query.trim()
  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(() => {
      (needle ? fetchVkAgentMaterials(needle, baseUrl) : loadRecentMaterials()).then(
        (items) => { if (!cancelled) setListing({ items, error: '' }) },
        (error) => { if (!cancelled) setListing({ items: [], error: vkErrorText(error, '解析结果列表获取失败') }) },
      )
    }, needle ? SEARCH_DEBOUNCE_MS : 0)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [needle, baseUrl, loadRecentMaterials])

  const clearPreviewTimer = useCallback(() => {
    if (previewTimer.current !== null) {
      window.clearTimeout(previewTimer.current)
      previewTimer.current = null
    }
  }, [])
  useEffect(() => clearPreviewTimer, [clearPreviewTimer])
  // 搜索换了列表,预览的那一行可能已经不在
  useEffect(() => {
    clearPreviewTimer()
    setPreview(null)
  }, [listing, clearPreviewTimer])

  const showPreview = (item: VkAgentMaterial, anchor: HTMLElement) => {
    clearPreviewTimer()
    setPreview({ item, anchor })
  }
  // 鼠标在一行上停 250ms 才弹;卡片已经开着时直接换成这一行
  const hoverRow = (item: VkAgentMaterial, anchor: HTMLElement) => {
    if (preview) {
      showPreview(item, anchor)
      return
    }
    clearPreviewTimer()
    previewTimer.current = window.setTimeout(() => {
      previewTimer.current = null
      setPreview({ item, anchor })
    }, PREVIEW_DELAY_MS)
  }
  const hidePreview = () => {
    clearPreviewTimer()
    setPreview(null)
  }

  const known = new Set(existing.map((item) => item.jobId))
  const room = MAX_AGENT_MATERIALS - existing.filter((item) => item.state !== 'failed').length
  const full = picked.length >= room
  const isPicked = (item: VkAgentMaterial) => picked.some((other) => other.job_id === item.job_id)
  /** 勾选状态,以及不能勾选时的原因(能勾选时为空)。 */
  const rowState = (item: VkAgentMaterial) => {
    const inConversation = known.has(item.job_id)
    const checked = inConversation || isPicked(item)
    const reason = inConversation ? '已在这段对话里' : !checked && full ? `一段对话最多 ${MAX_AGENT_MATERIALS} 条素材` : ''
    return { checked, reason }
  }
  const toggle = (item: VkAgentMaterial) => setPicked((current) => (current.some((other) => other.job_id === item.job_id)
    ? current.filter((other) => other.job_id !== item.job_id)
    : [...current, item]))

  const add = () => {
    const commit = () => {
      // 搜出来的那几条不在最近的列表里:摘要和字数先记下,素材卡片一出来就有
      rememberMaterialDetails(picked)
      addMaterials(picked.map((item) => ({
        jobId: item.job_id,
        title: item.title || item.url,
        url: item.url,
        parser: item.parser,
        ...(item.batch_id ? { batchId: item.batch_id } : {}),
      })))
    }
    const panel = panelRef.current
    // 按钮会跟着空状态一起换掉:选择框先就地淡出,再把素材加进去
    if (replacedOnAdd && !reduceMotion && panel) {
      stopMotion()
      setLeaving(true)
      const fade = animate(panel, { opacity: 0 }, { duration: 0.15 })
      motionRef.current = [fade]
      void fade.finished.then(commit)
      return
    }
    // 先加:按钮被挤到新位置,收起时折回它现在在的地方
    commit()
    onClose(false)
  }

  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-label="添加素材"
      className="glass-menu-surface glass-origin agent-picker"
      data-testid="agent-picker"
      data-closing={closing || leaving || undefined}
      style={menuStyle(position)}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        onClose(true)
      }}
    >
      <div className="glass-menu-content agent-picker-content">
        <label className="agent-picker-search">
          <Search size={14} aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            placeholder="搜索解析结果"
            aria-label="搜索解析结果"
            data-testid="agent-picker-search"
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <div className="agent-picker-list" onMouseLeave={hidePreview}>
          {listing === null && <p className="agent-picker-note">读取中…</p>}
          {listing?.error && <p className="agent-picker-note is-error" role="alert">{listing.error}</p>}
          {listing && !listing.error && listing.items.length === 0 && (
            <p className="agent-picker-note">{needle ? '没有找到' : '还没有解析完成的结果'}</p>
          )}
          {listing?.items.map((item) => {
            const { checked, reason } = rowState(item)
            const disabled = reason !== ''
            return (
              <SpringCheck
                key={item.job_id}
                className="agent-picker-row"
                data-disabled={disabled || undefined}
                checked={checked}
                disabled={disabled}
                aria-describedby={preview?.item.job_id === item.job_id ? previewId : undefined}
                onChange={() => toggle(item)}
                onMouseEnter={(event) => hoverRow(item, event.currentTarget)}
                onFocus={(event) => showPreview(item, event.currentTarget)}
                onBlur={hidePreview}
              >
                <span className="agent-picker-title">{item.title || item.url}</span>
                <ParserMark parser={item.parser} />
              </SpringCheck>
            )
          })}
        </div>
        <div className="agent-picker-footer">
          <button type="button" className="agent-picker-add" data-testid="agent-picker-add" disabled={picked.length === 0} onClick={add}>
            添加
          </button>
        </div>
      </div>
      <MaterialPreview id={previewId} preview={preview} reason={preview ? rowState(preview.item).reason : ''} panelRef={panelRef} />
    </div>,
    document.body,
  )
}
