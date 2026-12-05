/*!
 * 模型菜单。药丸、展开收起和换名字的动效移植自 Rare UI 的 Model Picker —— https://rareui.com/components/modelpicker
 * Copyright (c) 2026 Swami Malode
 * MIT + Commons Clause License Condition v1.0 + Attribution(见 README 的「致谢」)
 *
 * 菜单的结构照 Claude Code 的模型切换:上面是模型,当前的打勾,其余标 2、3、4……,按数字键直接选;
 * 下面几行各自往旁边展开一个子菜单。面板从药丸里长出来、收起时缩回药丸,子菜单从自己那一行长出来
 * (vocabulary 的 Origin-aware animation,见 originAware.ts)。
 */
import {
  Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
  type KeyboardEvent, type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import {
  AnimatePresence, motion, useMotionValue, useReducedMotion,
  type AnimationPlaybackControls, type Transition,
} from 'motion/react'
import { Check, ChevronRight, ChevronsUpDown, Search, TriangleAlert } from 'lucide-react'
import { useGlassMenuSurface } from './GlassMenu'
import { growFrom, shrinkInto } from './originAware'
import './ModelPicker.css'

export type MenuOption = {
  id: string
  label: string
  /** 行尾的小标签 */
  tag?: string
  /** 悬停时的说明 */
  title?: string
  /** 有就在行尾标 ⚠,悬停看这句 */
  warning?: string
}

/** 第一层下面往旁边展开的一行 */
export type Submenu = {
  key: string
  label: string
  /** 行上显示的当前值 */
  value?: string
  warning?: string
  options: readonly MenuOption[]
  selected: string | null
  onSelect: (id: string) => void
  /** 顶上带搜索框 */
  searchable?: boolean
  /** 选项下面的一行说明 */
  note?: string
}

type Phase = 'closed' | 'open' | 'closing'
type Via = 'keyboard' | 'pointer'

const EDGE = 8
const GAP = 8
const FLY_GAP = 4
// 子菜单第一行和它那一行对齐:等于 .model-picker-flyout 的上内边距
const FLY_PAD = 6
// 已经开着一个子菜单时,指针在别的子菜单行上停这么久才换:斜着移向子菜单会扫过别的行
const HOVER_MS = 120
const MAX_DIGIT = 9
const ROLL_STAGGER = 0.014

const ROLL: Transition = { type: 'spring', duration: 0.42, bounce: 0.1 }
const FLY: Transition = { duration: 0.14, ease: [0.23, 1, 0.32, 1] }
// 子菜单就在行旁边,从那一行长出来只要一点缩放
const FLY_SCALE = 0.9
const INSTANT: Transition = { duration: 0 }

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max))

/** el 的上边到 ancestor 上边的距离,按布局算,不受面板正在播的缩放影响。 */
function offsetTopWithin(el: HTMLElement, ancestor: HTMLElement) {
  let top = 0
  for (let node: HTMLElement | null = el; node && node !== ancestor; node = node.offsetParent as HTMLElement | null) {
    top += node.offsetTop
  }
  return top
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

function Warning({ text, size = 13 }: { text: string; size?: number }) {
  return (
    <span className="model-picker-warning" title={text}>
      <TriangleAlert size={size} aria-hidden="true" />
    </span>
  )
}

export type ModelPickerProps = {
  /** 第一层的模型,前 9 个可以按数字键选 */
  models: readonly MenuOption[]
  value: string | null
  onChange: (id: string) => void
  /** 模型下面的几组子菜单,每组前面一条分隔线 */
  sections: readonly (readonly Submenu[])[]
  /** 药丸上的模型名,和后面淡一点的说明 */
  name: string
  detail?: string
  warning?: string
  /** 药丸的悬停说明 */
  title?: string
  /** 药丸和菜单的无障碍名称 */
  label: string
  /** 药丸完整的无障碍名称;不给时是「label：name」 */
  ariaLabel?: string
  /** 每次展开时调,用来刷新列表 */
  onOpen?: () => void
  className?: string
  'data-testid'?: string
}

export function ModelPicker({
  models, value, onChange, sections, name, detail, warning, title, label, ariaLabel, onOpen, className,
  'data-testid': testId,
}: ModelPickerProps) {
  const reduced = !!useReducedMotion()
  const id = useId()
  const menuId = `${id}-menu`
  const rowId = (index: number) => `${id}-row-${index}`
  const submenus = useMemo(() => sections.flat(), [sections])

  const [phase, setPhase] = useState<Phase>('closed')
  const [active, setActive] = useState(-1)
  const [openSub, setOpenSub] = useState<string | null>(null)
  // 键盘现在在子菜单里(用键盘或指针进去过)
  const [inSub, setInSub] = useState(false)

  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const runningRef = useRef<AnimationPlaybackControls[]>([])
  const hoverTimer = useRef<number | undefined>(undefined)
  // 等着展开的子菜单;指针在同一行上移动时不重新计时
  const pendingRef = useRef<string | null | undefined>(undefined)
  useGlassMenuSurface(panelRef, phase !== 'closed')

  const open = phase === 'open'
  const sub = submenus.find((item) => item.key === openSub) ?? null

  const clearHover = () => {
    window.clearTimeout(hoverTimer.current)
    pendingRef.current = undefined
  }

  const show = () => {
    if (phase !== 'closed') return
    onOpen?.()
    setActive(Math.max(0, models.findIndex((model) => model.id === value)))
    setOpenSub(null)
    setInSub(false)
    setPhase('open')
  }

  // 鼠标选的把焦点还给药丸但不画焦点框,键盘选的画
  const close = (refocus: Via | false) => {
    if (phase !== 'open') return
    clearHover()
    setOpenSub(null)
    setInSub(false)
    setPhase(reduced ? 'closed' : 'closing')
    if (refocus) triggerRef.current?.focus({ preventScroll: true, focusVisible: refocus === 'keyboard' } as FocusOptions)
  }

  const chooseModel = (model: MenuOption, via: Via) => {
    if (model.id !== value) onChange(model.id)
    close(via)
  }

  const chooseOption = (target: Submenu, option: MenuOption, via: Via) => {
    if (option.id !== target.selected) target.onSelect(option.id)
    close(via)
  }

  const enterSub = (key: string) => {
    clearHover()
    setOpenSub(key)
    setInSub(true)
  }

  const leaveSub = () => {
    setOpenSub(null)
    setInSub(false)
    panelRef.current?.focus({ preventScroll: true })
  }

  // 指针停在某一行:子菜单行展开自己的子菜单,模型行收起开着的子菜单
  const hoverRow = (index: number, key: string | null) => {
    setActive(index)
    if (inSub) {
      setInSub(false)
      panelRef.current?.focus({ preventScroll: true })
    }
    if (key === openSub) {
      clearHover()
      return
    }
    if (pendingRef.current === key) return
    clearHover()
    if (!openSub && key) {
      setOpenSub(key)
      return
    }
    pendingRef.current = key
    hoverTimer.current = window.setTimeout(() => {
      pendingRef.current = undefined
      setOpenSub(key)
    }, HOVER_MS)
  }

  // 面板从药丸里长出来,收起时缩回药丸
  useLayoutEffect(() => {
    const trigger = triggerRef.current
    const panel = panelRef.current
    if (phase === 'closed' || !trigger || !panel) return
    runningRef.current.forEach((control) => control.stop())
    runningRef.current = []

    if (phase === 'open') {
      const pill = trigger.getBoundingClientRect()
      const height = panel.offsetHeight
      // 输入框在页面底部:放得下就开在药丸上方,贴着药丸往上长;否则开在下方
      const above = pill.top - GAP - EDGE >= height || pill.top > window.innerHeight - pill.bottom
      panel.style.left = `${clamp(pill.left, EDGE, window.innerWidth - EDGE - panel.offsetWidth)}px`
      if (above) {
        panel.style.top = 'auto'
        panel.style.bottom = `${window.innerHeight - pill.top + GAP}px`
      } else {
        panel.style.top = `${clamp(pill.bottom + GAP, EDGE, window.innerHeight - EDGE - height)}px`
        panel.style.bottom = 'auto'
      }
      panel.focus({ preventScroll: true })
      if (!reduced) runningRef.current = growFrom(panel, trigger)
      return
    }

    const finish = shrinkInto(panel, trigger)
    runningRef.current = finish
    void Promise.all(finish.map((control) => control.finished)).then(() => {
      if (runningRef.current === finish) setPhase('closed')
    })
  }, [phase, reduced])

  useEffect(() => () => {
    runningRef.current.forEach((control) => control.stop())
    window.clearTimeout(hoverTimer.current)
  }, [])

  useEffect(() => {
    if (!open) return undefined
    const outside = (event: PointerEvent) => {
      const target = event.target as Element
      const inside = triggerRef.current?.contains(target) || panelRef.current?.contains(target)
        || target.closest?.(`[data-owner="${CSS.escape(menuId)}"]`)
      if (!inside) close(false)
    }
    const resize = () => close(false)
    document.addEventListener('pointerdown', outside)
    window.addEventListener('resize', resize)
    return () => {
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('resize', resize)
    }
  })

  const rowCount = models.length + submenus.length
  const onPanelKey = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return
    const row = active - models.length
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setOpenSub(null)
      if (rowCount) setActive((n) => (n + (event.key === 'ArrowDown' ? 1 : -1) + rowCount) % rowCount)
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      setOpenSub(null)
      setActive(event.key === 'Home' ? 0 : rowCount - 1)
    } else if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowRight') {
      event.preventDefault()
      if (active >= 0 && active < models.length) {
        if (event.key !== 'ArrowRight') chooseModel(models[active], 'keyboard')
      } else if (submenus[row]) {
        enterSub(submenus[row].key)
      }
    } else if (/^[1-9]$/.test(event.key) && Number(event.key) <= Math.min(models.length, MAX_DIGIT)) {
      event.preventDefault()
      chooseModel(models[Number(event.key) - 1], 'keyboard')
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close('keyboard')
    } else if (event.key === 'Tab') {
      event.preventDefault()
      close('keyboard')
    }
  }

  const onTriggerKey = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      show()
    }
  }

  let subIndex = models.length
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`model-picker-trigger ${className ?? ''}`.trim()}
        data-testid={testId}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={ariaLabel ?? `${label}：${name}`}
        title={title}
        onClick={() => (open ? close('pointer') : show())}
        onKeyDown={onTriggerKey}
      >
        <RollingText text={name} roll={!reduced} />
        {detail && <span className="model-picker-detail">{detail}</span>}
        {warning && <Warning text={warning} size={12} />}
        <span className="model-picker-chevron"><ChevronsUpDown size={14} aria-hidden="true" /></span>
      </button>

      {phase !== 'closed' && createPortal(
        <div
          ref={panelRef}
          id={menuId}
          role="menu"
          aria-label={label}
          tabIndex={-1}
          aria-activedescendant={active >= 0 && !inSub ? rowId(active) : undefined}
          className="glass-menu-surface glass-origin model-picker-panel"
          data-closing={phase === 'closing' || undefined}
          onKeyDown={onPanelKey}
        >
          <div className="glass-menu-content">
            {models.map((model, i) => {
              const checked = model.id === value
              return (
                <div
                  key={model.id}
                  id={rowId(i)}
                  role="menuitemradio"
                  aria-checked={checked}
                  data-active={i === active || undefined}
                  className="model-picker-row"
                  title={model.title}
                  onPointerMove={() => hoverRow(i, null)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => chooseModel(model, 'pointer')}
                >
                  <span className="model-picker-row-name">{model.label}</span>
                  {model.tag && <span className="model-picker-tag">{model.tag}</span>}
                  {model.warning && <Warning text={model.warning} />}
                  <span className="model-picker-row-end" aria-hidden="true">
                    {checked ? <Check size={15} className="model-picker-check" /> : i < MAX_DIGIT ? i + 1 : null}
                  </span>
                </div>
              )
            })}
            {sections.map((section, s) => (
              <Fragment key={section.map((item) => item.key).join() || s}>
                {(s > 0 || models.length > 0) && <div role="separator" className="model-picker-separator" />}
                {section.map((item) => {
                  const index = subIndex++
                  return (
                    <div
                      key={item.key}
                      id={rowId(index)}
                      role="menuitem"
                      aria-haspopup="listbox"
                      aria-expanded={openSub === item.key}
                      data-sub={item.key}
                      data-active={index === active || openSub === item.key || undefined}
                      className="model-picker-row"
                      onPointerMove={() => hoverRow(index, item.key)}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        setActive(index)
                        clearHover()
                        setOpenSub(item.key)
                      }}
                    >
                      <span className="model-picker-row-name">{item.label}</span>
                      {item.value && <span className="model-picker-value">{item.value}</span>}
                      {item.warning && <Warning text={item.warning} />}
                      <ChevronRight size={14} className="model-picker-row-end model-picker-arrow" aria-hidden="true" />
                    </div>
                  )
                })}
              </Fragment>
            ))}
          </div>
        </div>,
        document.body,
      )}

      {phase !== 'closed' && createPortal(
        <AnimatePresence>
          {sub && (
            <Flyout
              key={sub.key}
              owner={menuId}
              panelRef={panelRef}
              sub={sub}
              focused={inSub}
              reduced={reduced}
              onEnter={() => {
                clearHover()
                setInSub(true)
              }}
              onPick={(option, via) => chooseOption(sub, option, via)}
              onBack={leaveSub}
              onClose={() => close('keyboard')}
            />
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  )
}

function Flyout({ owner, panelRef, sub, focused, reduced, onEnter, onPick, onBack, onClose }: {
  /** 所属菜单的 id:点在子菜单里不算点到菜单外面 */
  owner: string
  panelRef: RefObject<HTMLDivElement | null>
  sub: Submenu
  /** 键盘在这个子菜单里 */
  focused: boolean
  reduced: boolean
  onEnter: () => void
  onPick: (option: MenuOption, via: Via) => void
  onBack: () => void
  onClose: () => void
}) {
  const id = useId()
  const listId = `${id}-list`
  const optionId = (index: number) => `${id}-option-${index}`
  const [query, setQuery] = useState('')
  const flyoutRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return needle
      ? sub.options.filter((option) => `${option.label} ${option.id}`.toLocaleLowerCase().includes(needle))
      : sub.options
  }, [sub.options, query])
  const [active, setActive] = useState(() => Math.max(0, sub.options.findIndex((option) => option.id === sub.selected)))
  const current = filtered[active]
  const originX = useMotionValue('0px')
  const originY = useMotionValue('50%')
  useGlassMenuSurface(flyoutRef, true)

  // 贴着面板右边、和自己那一行对齐,从那一行贴着面板的边上长出来;右边放不下就放左边。
  // 面板可能还在长,位置都按布局算
  useLayoutEffect(() => {
    const panel = panelRef.current
    const flyout = flyoutRef.current
    const row = panel?.querySelector<HTMLElement>(`[data-sub="${CSS.escape(sub.key)}"]`)
    if (!panel || !flyout || !row) return
    const width = flyout.offsetWidth
    const right = panel.offsetLeft + panel.offsetWidth + FLY_GAP
    const onRight = right + width <= window.innerWidth - EDGE
    const rowTop = panel.offsetTop + offsetTopWithin(row, panel)
    const top = clamp(rowTop - FLY_PAD, EDGE, window.innerHeight - EDGE - flyout.offsetHeight)
    flyout.style.left = `${onRight ? right : Math.max(EDGE, panel.offsetLeft - FLY_GAP - width)}px`
    flyout.style.top = `${top}px`
    originX.set(onRight ? '0px' : '100%')
    originY.set(`${rowTop + row.offsetHeight / 2 - top}px`)
  }, [panelRef, sub.key, filtered.length, originX, originY])

  useEffect(() => {
    if (focused) (sub.searchable ? inputRef.current : listRef.current)?.focus({ preventScroll: true })
  }, [focused, sub.searchable])

  useEffect(() => {
    const list = listRef.current
    const row = list?.querySelector<HTMLElement>(`[data-index="${active}"]`)
    if (!list || !row) return
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop - 4
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight + 4
    }
  }, [active, filtered])

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return
    const count = filtered.length
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (count) setActive((n) => (n + (event.key === 'ArrowDown' ? 1 : -1) + count) % count)
    } else if ((event.key === 'Home' || event.key === 'End') && !sub.searchable) {
      event.preventDefault()
      setActive(event.key === 'Home' ? 0 : Math.max(0, count - 1))
    } else if (event.key === 'Enter' || (event.key === ' ' && !sub.searchable)) {
      event.preventDefault()
      if (current) onPick(current, 'keyboard')
    } else if (event.key === 'Escape' || (event.key === 'ArrowLeft' && !query)) {
      event.preventDefault()
      event.stopPropagation()
      onBack()
    } else if (event.key === 'Tab') {
      event.preventDefault()
      onClose()
    }
  }

  return (
    <motion.div
      ref={flyoutRef}
      className="glass-menu-surface model-picker-flyout"
      data-owner={owner}
      data-searchable={sub.searchable || undefined}
      style={{ originX, originY }}
      initial={reduced ? false : { opacity: 0, scale: FLY_SCALE }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: FLY_SCALE, transition: reduced ? INSTANT : { duration: 0.1 } }}
      transition={reduced ? INSTANT : FLY}
      onPointerEnter={onEnter}
      onKeyDown={onKeyDown}
    >
      <div className="glass-menu-content">
        {sub.searchable && (
          <label className="model-picker-search">
            <Search size={14} aria-hidden="true" />
            <input
              ref={inputRef}
              value={query}
              placeholder="搜索模型"
              role="combobox"
              aria-label="搜索模型"
              aria-expanded
              aria-controls={listId}
              aria-activedescendant={current ? optionId(active) : undefined}
              onChange={(event) => {
                setQuery(event.target.value)
                setActive(0)
              }}
            />
          </label>
        )}
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label={sub.label}
          tabIndex={sub.searchable ? undefined : -1}
          aria-activedescendant={!sub.searchable && current ? optionId(active) : undefined}
          className="model-picker-options"
        >
          {filtered.map((option, i) => (
            <div
              key={option.id}
              id={optionId(i)}
              role="option"
              data-index={i}
              aria-selected={option.id === sub.selected}
              data-active={i === active || undefined}
              className="model-picker-row"
              title={option.title}
              onPointerMove={() => setActive(i)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onPick(option, 'pointer')}
            >
              <span className="model-picker-row-name">{option.label}</span>
              {option.tag && <span className="model-picker-tag">{option.tag}</span>}
              {option.warning && <Warning text={option.warning} />}
              <span className="model-picker-row-end" aria-hidden="true">
                {option.id === sub.selected && <Check size={15} className="model-picker-check" />}
              </span>
            </div>
          ))}
          {!filtered.length && <div className="model-picker-empty">没有匹配的模型</div>}
        </div>
        {sub.note && <div className="model-picker-note">{sub.note}</div>}
      </div>
    </motion.div>
  )
}
