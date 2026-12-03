import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Plus, Search, X } from 'lucide-react'
import { menuStyle, useGlassMenuSurface, usePortalMenu } from '../../components/GlassMenu'
import { fetchVkAgentMaterials, type VkAgentMaterial, type VkAgentParser } from '../../host/vkClient'
import { vkTaskNumberFor, vkTaskNumberForBatch } from '../vk/taskUiState'
import { vkErrorText } from '../vk/vkErrors'
import type { AgentMaterial } from './agentHistory'
import { AGENT_ACTIONS, MAX_AGENT_MATERIALS, useActiveMaterials, useAgent } from './agentStore'

const SEARCH_DEBOUNCE_MS = 250

/** 素材在视频解析里的任务编号:批量提交的按批次编号,单条的按任务编号;还没编号的不显示。 */
function TaskNumber({ jobId, batchId }: { jobId: string; batchId?: string | null }) {
  const number = vkTaskNumberForBatch(batchId ?? null) ?? vkTaskNumberFor(jobId)
  return number === null ? null : <span className="agent-material-number">任务 {number}</span>
}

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
      <TaskNumber jobId={material.jobId} batchId={material.batchId} />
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

/** 「添加素材」按钮和它弹出的选择框。 */
export function AgentMaterialPicker({ className, testId }: { className?: string; testId?: string }) {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const close = useCallback((refocus: boolean) => {
    setOpen(false)
    if (refocus) triggerRef.current?.focus()
  }, [])
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={className}
        data-testid={testId}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Plus size={14} aria-hidden="true" />
        添加素材
      </button>
      {open && <PickerPanel triggerRef={triggerRef} onClose={close} />}
    </>
  )
}

type Listing = { items: VkAgentMaterial[]; error: string }

/** 搜索已完成的解析结果,多选后加进正在看的对话;已在对话里的勾上且不能改。 */
function PickerPanel({ triggerRef, onClose }: {
  triggerRef: RefObject<HTMLButtonElement>
  onClose: (refocus: boolean) => void
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const baseUrl = useAgent((state) => state.baseUrl)
  const addMaterials = useAgent((state) => state.addMaterials)
  const existing = useActiveMaterials()
  const [query, setQuery] = useState('')
  const [listing, setListing] = useState<Listing | null>(null)
  const [picked, setPicked] = useState<VkAgentMaterial[]>([])
  const dismiss = useCallback(() => onClose(false), [onClose])
  const position = usePortalMenu(true, triggerRef, panelRef, dismiss, `${listing?.items.length ?? -1}:${listing?.error ?? ''}`)
  useGlassMenuSurface(panelRef, true)

  const placed = position !== null
  useEffect(() => {
    if (placed) inputRef.current?.focus({ preventScroll: true })
  }, [placed])

  // 打开就列最近完成的;输入停下来 250ms 再按关键词搜
  const needle = query.trim()
  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(() => {
      fetchVkAgentMaterials(needle, baseUrl).then(
        (items) => { if (!cancelled) setListing({ items, error: '' }) },
        (error) => { if (!cancelled) setListing({ items: [], error: vkErrorText(error, '解析结果列表获取失败') }) },
      )
    }, needle ? SEARCH_DEBOUNCE_MS : 0)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [needle, baseUrl])

  const known = new Set(existing.map((item) => item.jobId))
  const room = MAX_AGENT_MATERIALS - existing.filter((item) => item.state !== 'failed').length
  const full = picked.length >= room
  const isPicked = (item: VkAgentMaterial) => picked.some((other) => other.job_id === item.job_id)
  const toggle = (item: VkAgentMaterial) => setPicked((current) => (current.some((other) => other.job_id === item.job_id)
    ? current.filter((other) => other.job_id !== item.job_id)
    : [...current, item]))

  const add = () => {
    addMaterials(picked.map((item) => ({
      jobId: item.job_id,
      title: item.title || item.url,
      url: item.url,
      parser: item.parser,
      ...(item.batch_id ? { batchId: item.batch_id } : {}),
    })))
    onClose(false)
  }

  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-label="添加素材"
      className="glass-menu-surface agent-picker"
      data-testid="agent-picker"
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
        <div className="agent-picker-list">
          {listing === null && <p className="agent-picker-note">读取中…</p>}
          {listing?.error && <p className="agent-picker-note is-error" role="alert">{listing.error}</p>}
          {listing && !listing.error && listing.items.length === 0 && (
            <p className="agent-picker-note">{needle ? '没有找到' : '还没有解析完成的结果'}</p>
          )}
          {listing?.items.map((item) => {
            const inConversation = known.has(item.job_id)
            const checked = inConversation || isPicked(item)
            const disabled = inConversation || (!checked && full)
            const title = item.title || item.url
            return (
              <label
                key={item.job_id}
                className="agent-picker-row"
                data-disabled={disabled || undefined}
                title={inConversation ? '已在这段对话里' : disabled ? `一段对话最多 ${MAX_AGENT_MATERIALS} 条素材` : title}
              >
                <input type="checkbox" checked={checked} disabled={disabled} onChange={() => toggle(item)} />
                <TaskNumber jobId={item.job_id} batchId={item.batch_id} />
                <span className="agent-picker-title">{title}</span>
                <ParserMark parser={item.parser} />
              </label>
            )
          })}
        </div>
        <div className="agent-picker-footer">
          <button type="button" className="agent-picker-add" data-testid="agent-picker-add" disabled={picked.length === 0} onClick={add}>
            添加
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
