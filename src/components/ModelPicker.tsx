/*!
 * 模型选择器。移植自 Rare UI 的 Model Picker —— https://rareui.com/components/modelpicker
 * Copyright (c) 2026 Swami Malode
 * MIT + Commons Clause License Condition v1.0 + Attribution(见 README 的「致谢」)
 *
 * 点药丸,列表从药丸里展开,当前那一行正好压在药丸上;选中后列表收起,被选的那一行回到药丸里。
 * 和原版不同:面板 portal 到 body、fixed 定位;外观是爪爪的玻璃面,展开收起只动 clip-path、
 * 位移和透明度,不改尺寸(Hyalite 按尺寸生成位移图);不分组;底部只有一行说明。
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  AnimatePresence, animate, motion, useReducedMotion,
  type AnimationPlaybackControls, type Transition, type Variants,
} from 'motion/react'
import { Check, ChevronsUpDown, Search } from 'lucide-react'
import { useGlassMenuSurface } from './GlassMenu'
import { fold, insetAround, unfold } from './unfold'
import './ModelPicker.css'

export type PickerModel = {
  id: string
  name: string
  icon?: ReactNode
  /** 行尾的小标签 */
  tag?: string
  /** 停在这一行时底部显示的说明 */
  description?: string
}

type Phase = 'closed' | 'open' | 'closing'
type Point = { x: number; y: number }

const PANEL_WIDTH = 288
const PANEL_RADIUS = 12
const EDGE = 8
const ROLL_STAGGER = 0.014

const OPEN: Transition = { type: 'spring', duration: 0.42, bounce: 0.14 }
const CLOSE: Transition = { type: 'spring', duration: 0.36, bounce: 0.06 }
const SLIDE: Transition = { type: 'spring', duration: 0.3, bounce: 0.12 }
// 快且不回弹,高亮跟住指针而不是拖在后面
const TRACK: Transition = { type: 'spring', duration: 0.18, bounce: 0 }
const ROLL: Transition = { type: 'spring', duration: 0.42, bounce: 0.1 }
const INSTANT: Transition = { duration: 0 }

const swapVariants: Variants = {
  enter: { opacity: 0, scale: 0.5, filter: 'blur(4px)' },
  center: { opacity: 1, scale: 1, filter: 'blur(0px)' },
  exit: { opacity: 0, scale: 0.5, filter: 'blur(4px)' },
}

function RollingText({ text, roll }: { text: string; roll: boolean }) {
  // 字按第几次出现来认,两个名字共有的字滑到新位置,不重新滚
  const seen: Record<string, number> = {}
  const letters = [...text].map((char) => {
    seen[char] = (seen[char] ?? 0) + 1
    return { char, key: `${char}${seen[char]}` }
  })
  return (
    <span aria-hidden="true" className="model-picker-name">
      <AnimatePresence mode="popLayout" initial={false}>
        {letters.map(({ char, key }, i) => (
          <motion.span
            key={key}
            layout={roll ? 'position' : false}
            initial={{ opacity: 0, y: '0.7em', filter: 'blur(3px)' }}
            animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
            exit={{ opacity: 0, y: '-0.7em', filter: 'blur(3px)', transition: roll ? { duration: 0.12 } : INSTANT }}
            transition={roll ? { ...ROLL, delay: i * ROLL_STAGGER } : INSTANT}
          >
            {char}
          </motion.span>
        ))}
      </AnimatePresence>
    </span>
  )
}

export type ModelPickerProps = {
  models: readonly PickerModel[]
  /** 选中的 id;不在 models 里时药丸显示 placeholder */
  value: string | null
  onChange: (id: string) => void
  /** 每次展开时调,用来刷新列表 */
  onOpen?: () => void
  /** 药丸和列表的无障碍名称 */
  label: string
  placeholder: string
  className?: string
  'data-testid'?: string
}

export function ModelPicker({ models, value, onChange, onOpen, label, placeholder, className, 'data-testid': testId }: ModelPickerProps) {
  const reduced = !!useReducedMotion()
  const id = useId()
  const listId = `${id}-list`
  const selected = models.find((model) => model.id === value)

  const [phase, setPhase] = useState<Phase>('closed')
  const [foldTo, setFoldTo] = useState<string | undefined>(undefined)
  const [picked, setPicked] = useState<string | undefined>(undefined)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)

  const triggerRef = useRef<HTMLButtonElement>(null)
  const triggerIconRef = useRef<HTMLSpanElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const highlightRef = useRef<HTMLDivElement>(null)
  const highlightPlacedRef = useRef(false)
  const placeRef = useRef<Point>({ x: 0, y: 0 })
  const runningRef = useRef<AnimationPlaybackControls[]>([])
  useGlassMenuSurface(panelRef, phase !== 'closed')

  const open = phase === 'open'
  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return needle
      ? models.filter((model) => `${model.name} ${model.description ?? ''}`.toLocaleLowerCase().includes(needle))
      : models
  }, [models, query])
  const current = filtered[active]

  const show = () => {
    if (phase !== 'closed') return
    onOpen?.()
    setQuery('')
    setActive(Math.max(0, models.findIndex((model) => model.id === value)))
    setPhase('open')
  }

  // 鼠标选的把焦点还给药丸但不画焦点框,键盘选的画
  const close = (to: string | undefined, refocus: 'keyboard' | 'pointer' | false) => {
    if (phase !== 'open') return
    setFoldTo(to)
    setPhase(reduced ? 'closed' : 'closing')
    if (refocus) triggerRef.current?.focus({ preventScroll: true, focusVisible: refocus === 'keyboard' } as FocusOptions)
  }

  const choose = (model: PickerModel, via: 'keyboard' | 'pointer') => {
    if (model.id !== value) onChange(model.id)
    setPicked(model.id)
    close(model.id, via)
  }

  // 面板一出现就是最终大小:药丸大小的窗口从选中那一行开到整块,收起时再收回被选的那一行
  useLayoutEffect(() => {
    const trigger = triggerRef.current
    const pillIcon = triggerIconRef.current
    const panel = panelRef.current
    const list = listRef.current
    if (phase === 'closed' || !trigger || !pillIcon || !panel || !list) return

    const pill = trigger.getBoundingClientRect()
    const height = panel.offsetHeight
    // 某一行的图标和中线正好压在药丸的图标和中线上时,面板左上角在视口里的位置
    const alignTo = (row: Element | null | undefined): Point | null => {
      const icon = row?.querySelector('[data-slot="model-picker-icon"]')
      if (!row || !icon) return null
      const box = panel.getBoundingClientRect()
      const rowRect = row.getBoundingClientRect()
      return {
        x: pillIcon.getBoundingClientRect().left - (icon.getBoundingClientRect().left - box.left),
        y: pill.top + pill.height / 2 - (rowRect.top + rowRect.height / 2 - box.top),
      }
    }
    // 面板在 at 时,药丸那一块
    const pillWindow = (at: Point) => insetAround(
      { top: pill.top - at.y, left: pill.left - at.x, width: pill.width, height: pill.height },
      PANEL_WIDTH,
      height,
      pill.height / 2,
    )

    runningRef.current.forEach((control) => control.stop())
    runningRef.current = []

    if (phase === 'open') {
      const row = list.querySelector<HTMLElement>('[aria-selected="true"]')
      if (row && list.scrollHeight > list.clientHeight) {
        list.scrollTop = row.offsetTop - list.clientHeight / 2 + row.offsetHeight / 2
      }
      const aligned = alignTo(row) ?? { x: pill.left, y: pill.top }
      const place = {
        x: Math.max(EDGE, Math.min(aligned.x, window.innerWidth - EDGE - PANEL_WIDTH)),
        y: Math.max(EDGE, Math.min(aligned.y, window.innerHeight - EDGE - height)),
      }
      placeRef.current = place
      panel.style.left = `${place.x}px`
      panel.style.top = `${place.y}px`
      inputRef.current?.focus({ preventScroll: true })
      if (reduced) return
      runningRef.current = [
        unfold(panel, pillWindow(place), PANEL_RADIUS, OPEN),
        animate(panel, { opacity: [0, 1] }, { duration: 0.12 }),
      ]
      return
    }

    // 收起:被选的那一行随面板回到药丸,周围的部分被裁掉;玻璃面在最后淡出,药丸同时淡回来
    const from = placeRef.current
    const row = foldTo ? list.querySelector(`[data-id="${CSS.escape(foldTo)}"]`) : null
    const rowRect = row?.getBoundingClientRect()
    const listRect = list.getBoundingClientRect()
    // 滚出列表的行被列表裁掉了,收到它那里只会剩一个空窗口
    const visible = rowRect && rowRect.top >= listRect.top - 1 && rowRect.bottom <= listRect.bottom + 1
    const aligned = visible ? alignTo(row) : null
    const to = aligned ?? from
    const finish = [
      fold(panel, pillWindow(to), PANEL_RADIUS, CLOSE),
      animate(panel, { x: to.x - from.x, y: to.y - from.y }, CLOSE),
      animate(panel, { opacity: 0 }, aligned ? { duration: 0.16, delay: 0.2 } : { duration: 0.12 }),
    ]
    runningRef.current = finish
    void Promise.all(finish.map((control) => control.finished)).then(() => {
      if (runningRef.current === finish) setPhase('closed')
    })
  }, [phase, foldTo, reduced])

  useEffect(() => () => runningRef.current.forEach((control) => control.stop()), [])

  useEffect(() => {
    if (!open) return undefined
    const outside = (event: PointerEvent) => {
      const target = event.target as Node
      if (!triggerRef.current?.contains(target) && !panelRef.current?.contains(target)) close(value ?? undefined, false)
    }
    const resize = () => close(value ?? undefined, false)
    document.addEventListener('pointerdown', outside)
    window.addEventListener('resize', resize)
    return () => {
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('resize', resize)
    }
  })

  // 用布局偏移而不是屏幕坐标定位,上层缩放不会让它错位
  useLayoutEffect(() => {
    const highlight = highlightRef.current
    const row = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)
    if (!highlight) {
      highlightPlacedRef.current = false
      return
    }
    if (!row || phase === 'closing') {
      animate(highlight, { opacity: 0 }, reduced ? INSTANT : { duration: 0.15 })
      return
    }
    animate(highlight, { y: row.offsetTop, height: row.offsetHeight, opacity: 1 }, highlightPlacedRef.current && !reduced ? TRACK : INSTANT)
    highlightPlacedRef.current = true
  }, [active, filtered, phase, reduced])

  useEffect(() => {
    const list = listRef.current
    const row = list?.querySelector<HTMLElement>(`[data-index="${active}"]`)
    if (!open || !list || !row) return
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop - 6
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight + 6
    }
  }, [active, open])

  const onPanelKey = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return
    const count = filtered.length
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (count) setActive((n) => (n + (event.key === 'ArrowDown' ? 1 : -1) + count) % count)
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      setActive(event.key === 'Home' ? 0 : Math.max(0, count - 1))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (current) choose(current, 'keyboard')
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close(value ?? undefined, 'keyboard')
    } else if (event.key === 'Tab') {
      close(value ?? undefined, false)
    }
  }

  const onTriggerKey = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      show()
    }
  }

  // 选中的那一行已经飞回药丸,只有从外面换了值才按字滚动
  const roll = !reduced && !!selected && selected.id !== picked
  const name = selected?.name ?? placeholder

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`model-picker-trigger ${className ?? ''}`.trim()}
        data-testid={testId}
        data-unfolded={open || undefined}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={`${label}：${name}`}
        onClick={() => (open ? close(value ?? undefined, 'pointer') : show())}
        onKeyDown={onTriggerKey}
      >
        <span ref={triggerIconRef} className="model-picker-icon">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={selected?.id ?? ''}
              variants={swapVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={roll ? ROLL : INSTANT}
            >
              {selected?.icon}
            </motion.span>
          </AnimatePresence>
        </span>
        <RollingText text={name} roll={roll} />
        <motion.span
          className="model-picker-chevron"
          animate={{ opacity: phase === 'closed' ? 0.45 : 0 }}
          transition={reduced || phase !== 'closed' ? INSTANT : { duration: 0.25 }}
        >
          <ChevronsUpDown size={14} aria-hidden="true" />
        </motion.span>
      </button>

      {phase !== 'closed' && createPortal(
        <div
          ref={panelRef}
          className="glass-menu-surface glass-unfold model-picker-panel"
          data-closing={phase === 'closing' || undefined}
          onKeyDown={onPanelKey}
        >
          <div className="glass-menu-content model-picker-content">
            <label className="model-picker-search">
              <Search size={14} aria-hidden="true" />
              <input
                ref={inputRef}
                value={query}
                placeholder="搜索模型"
                role="combobox"
                aria-label="搜索模型"
                aria-expanded={open}
                aria-controls={listId}
                aria-activedescendant={current ? `${id}-option-${active}` : undefined}
                onChange={(event) => {
                  setQuery(event.target.value)
                  setActive(0)
                }}
              />
            </label>
            <div ref={listRef} id={listId} role="listbox" aria-label={label} className="model-picker-list">
              <div ref={highlightRef} aria-hidden="true" className="model-picker-highlight" />
              {filtered.map((model, i) => {
                const isSelected = model.id === value
                return (
                  <div
                    key={model.id}
                    id={`${id}-option-${i}`}
                    role="option"
                    aria-selected={isSelected}
                    data-id={model.id}
                    data-index={i}
                    data-active={i === active || model.id === foldTo || undefined}
                    className="model-picker-row"
                    onPointerMove={() => setActive(i)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => choose(model, 'pointer')}
                  >
                    <span data-slot="model-picker-icon" className="model-picker-icon">{model.icon}</span>
                    <span className="model-picker-row-name">{model.name}</span>
                    {model.tag && <span className="model-picker-tag">{model.tag}</span>}
                    {isSelected && <Check size={14} className="model-picker-check" aria-hidden="true" />}
                  </div>
                )
              })}
              {!filtered.length && <div className="model-picker-empty">没有匹配的模型</div>}
            </div>
            {current?.description && (
              <div className="model-picker-footer">
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.span
                    key={current.id}
                    initial={{ opacity: 0, y: 4, filter: 'blur(3px)' }}
                    animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                    exit={{ opacity: 0, y: -4, filter: 'blur(3px)' }}
                    transition={reduced ? INSTANT : SLIDE}
                  >
                    {current.description}
                  </motion.span>
                </AnimatePresence>
              </div>
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
