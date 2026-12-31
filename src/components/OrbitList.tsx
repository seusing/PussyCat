/*!
 * 词转盘,移植自 Rare UI 的 Orbit list —— https://rareui.com/components/orbitlist
 * Copyright (c) 2026 Swami Malode
 * MIT + Commons Clause License Condition v1.0 + Attribution(见 README 的「致谢」)
 *
 * 弧形的一列字、刻度、指针、自动走字、拖拽、滚轮和键盘照原版(尺寸用它演示里的),去掉了声音。
 * 另加摇奖机的转法(roll):往下飞快地转过几十行,越转越慢,过头一点再弹回来停住;转得快时没有选中的行,
 * 字按速度竖着糊开。点指针就随机摇一个。
 */
import {
  forwardRef, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState,
  type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode,
} from 'react'
import {
  animate, motion, useMotionValue, useMotionValueEvent, useReducedMotion, useSpring, useTransform, useVelocity,
  type AnimationPlaybackControls, type MotionValue,
} from 'motion/react'
import './OrbitList.css'

export type OrbitListItem = { id: string; label: string; meta?: ReactNode }

export type OrbitListHandle = {
  /** 停在离得最近的一行,返回它是第几个 */
  settle: () => number
}

type OrbitListProps = {
  label: string
  items: OrbitListItem[]
  /** 换了一份列表(值变了)就摇一次,停在第一个 */
  rollKey: string
  /** 指针按钮的名字:点它随机摇一个 */
  rollLabel: string
  /** 隔一会儿自己走一行;鼠标在上面、有焦点或正在拖时停下 */
  autoPlay: boolean
  /** 停住不动,不理拖拽和滚轮 */
  still?: boolean
  /** 盖在转盘上的内容;--orbit-text 是选中那一行文字的左边,--orbit-row 是行高 */
  children?: ReactNode
}

// 指针和刻度按 23px 的行画,跟着行高放大
const ROW = 37
const RADIUS = 790
const SHIFT = 78
const INTERVAL = 2400
const SCALE = ROW / 23
const POINTER_W = 10
const POINTER_H = 12
// 文字离指针后缘这么远,刻度在两者之间
const POINTER_GAP = 36
const TICK_INSET = 22
const TICK = 7
const TICK_ACTIVE = 13
const TICK_MINOR = 3
const EDGE = 24
const FALLBACK_HEIGHT = 440
const DRAG_THRESHOLD = 4
const WHEEL_SETTLE = 160
const FLING = 0.18
const SPIN = { type: 'spring', duration: 0.9, bounce: 0 } as const
const NEEDLE = { stiffness: 140, damping: 20 } as const
const MAX_TILT = 18
const STEP_RAD = ROW / RADIUS

// 摇一次至少转过这么多行
const ROLL_ROWS = 48
const ROLL_SECONDS = 3
// 过头这么多行再弹回来
const ROLL_OVER = 0.32
// 每秒转过这么多行以上,没有哪一行算选中
const FAST = 7
const MAX_BLUR = 7

const mod = (n: number, m: number) => ((n % m) + m) % m
const wrap = (n: number, m: number) => mod(n + m / 2, m) - m / 2

export const OrbitList = forwardRef<OrbitListHandle, OrbitListProps>(function OrbitList({
  label, items, rollKey, rollLabel, autoPlay, still = false, children,
}, ref) {
  const reduceMotion = Boolean(useReducedMotion())
  const count = items.length
  const rootRef = useRef<HTMLDivElement>(null)
  const blurRef = useRef<SVGFEGaussianBlurElement>(null)
  const blurId = useId()
  const [height, setHeight] = useState(FALLBACK_HEIGHT)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [rolling, setRolling] = useState(false)
  // 选中的那一行,不折回列表长度以内;转得快时没有
  const [active, setActive] = useState<number | null>(0)

  const rotation = useMotionValue(0)
  const velocity = useVelocity(rotation)
  const target = useRef(0)
  const controls = useRef<AnimationPlaybackControls | null>(null)

  const halfAngle = Math.asin(Math.min(1, height / 2 / RADIUS))
  const visibleSlots = 2 * Math.ceil(halfAngle / STEP_RAD) + 1
  // 列表短的时候绕着转盘重复,把弧填满
  const total = count ? count * Math.max(1, Math.ceil((visibleSlots + 2) / count)) : 0
  const lean = RADIUS * (1 - Math.cos(halfAngle)) + (ROW / 2) * Math.sin(halfAngle)
  const inset = EDGE + Math.max(0, lean - POINTER_GAP * SCALE)
  const textStart = inset + POINTER_GAP * SCALE

  useMotionValueEvent(rotation, 'change', (r) => {
    setActive(rolling && Math.abs(rotation.getVelocity()) > FAST ? null : Math.round(r))
  })
  useMotionValueEvent(velocity, 'change', (v) => {
    const blur = rolling ? Math.min(MAX_BLUR, Math.max(0, Math.abs(v) - FAST) / 9) : 0
    blurRef.current?.setAttribute('stdDeviation', `0 ${blur.toFixed(2)}`)
  })

  // 指针像搭在刻度上的拨片,被转动带歪
  const tilt = useSpring(
    useTransform(velocity, (v) => (reduceMotion ? 0 : Math.max(-MAX_TILT, Math.min(MAX_TILT, -v * 5)))),
    NEEDLE,
  )

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return undefined
    const measure = () => setHeight(root.clientHeight || FALLBACK_HEIGHT)
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    return () => observer.disconnect()
  }, [])

  useEffect(() => () => controls.current?.stop(), [])

  const spin = useCallback((to: number, velocity = 0) => {
    target.current = to
    controls.current?.stop()
    setRolling(false)
    if (reduceMotion) rotation.jump(to)
    else controls.current = animate(rotation, to, { ...SPIN, velocity })
    if (reduceMotion) setActive(to)
  }, [reduceMotion, rotation])

  /** 往下(序号变小)转,停在第 index 个 */
  const roll = useCallback((index: number) => {
    const from = Math.round(rotation.get()) - ROLL_ROWS
    const to = from - mod(from - index, count)
    if (reduceMotion) {
      spin(to)
      return
    }
    target.current = to
    controls.current?.stop()
    setRolling(true)
    controls.current = animate(rotation, [rotation.get(), to - ROLL_OVER, to], {
      duration: ROLL_SECONDS,
      times: [0, 0.88, 1],
      ease: [[0.16, 0.62, 0.24, 1], 'easeInOut'],
      onComplete: () => setRolling(false),
    })
  }, [count, reduceMotion, rotation, spin])

  const stillRef = useRef(still)
  useLayoutEffect(() => { stillRef.current = still })
  useEffect(() => {
    if (count && !stillRef.current) {
      roll(0)
      return
    }
    // 一个词都没有,或者用户正在上面输入:不转,直接摆到第一个
    controls.current?.stop()
    setRolling(false)
    target.current = 0
    rotation.jump(0)
    setActive(0)
    // 只在换了列表时摇
  }, [rollKey])

  useImperativeHandle(ref, () => ({
    settle: () => {
      const nearest = Math.round(rotation.get())
      spin(nearest)
      return count ? mod(nearest, count) : 0
    },
  }), [count, rotation, spin])

  const paused = !autoPlay || still || hovered || focused || dragging || rolling
  useEffect(() => {
    if (paused || reduceMotion || count < 2) return undefined
    const id = window.setInterval(() => spin(target.current + 1), INTERVAL)
    return () => window.clearInterval(id)
  }, [paused, reduceMotion, count, spin])

  useEffect(() => {
    const root = rootRef.current
    if (!root || still || !count) return undefined
    let settle = 0
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY
      controls.current?.stop()
      setRolling(false)
      rotation.set(rotation.get() + delta / ROW / 2)
      window.clearTimeout(settle)
      settle = window.setTimeout(() => spin(Math.round(rotation.get())), WHEEL_SETTLE)
    }
    root.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      root.removeEventListener('wheel', onWheel)
      window.clearTimeout(settle)
    }
  }, [count, rotation, spin, still])

  const drag = useRef<{ id: number; y: number; from: number; active: boolean } | null>(null)
  const swallowClick = useRef(false)

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    // 拖着的时候又按下一根手指,不能把前一根的松手弄丢
    if (still || !count || event.button !== 0 || drag.current?.active) return
    swallowClick.current = false
    drag.current = { id: event.pointerId, y: event.clientY, from: rotation.get(), active: false }
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current
    if (!state || state.id !== event.pointerId) return
    // 没拖起来就在外面松手了,现在只是鼠标又经过
    if (!state.active && event.buttons === 0) {
      drag.current = null
      return
    }
    const dy = event.clientY - state.y
    if (!state.active) {
      if (Math.abs(dy) < DRAG_THRESHOLD) return
      // 拖起来了才接管指针,普通的点击照样落到那一行上
      state.active = true
      event.currentTarget.setPointerCapture(event.pointerId)
      controls.current?.stop()
      setRolling(false)
      setDragging(true)
    }
    rotation.set(state.from - dy / ROW)
  }
  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current
    if (!state || state.id !== event.pointerId) return
    drag.current = null
    if (!state.active) return
    swallowClick.current = true
    setDragging(false)
    const v = rotation.getVelocity()
    spin(Math.round(rotation.get() + v * FLING), v)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (still || !count) return
    const current = mod(target.current, count)
    const steps: Record<string, number> = {
      ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1, Home: wrap(-current, count), End: wrap(count - 1 - current, count),
    }
    if (steps[event.key] === undefined) return
    event.preventDefault()
    spin(target.current + steps[event.key])
  }

  const now = count ? mod(active ?? target.current, count) : 0
  const slot = active === null || !total ? null : mod(active, total)

  return (
    <div
      ref={rootRef}
      className="orbit"
      data-still={still || undefined}
      data-fast={(rolling && active === null) || undefined}
      style={{ '--orbit-text': `${textStart + SHIFT}px`, '--orbit-row': `${ROW}px` } as CSSProperties}
      onPointerEnter={(event) => { if (event.pointerType === 'mouse') setHovered(true) }}
      onPointerLeave={() => setHovered(false)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onClickCapture={(event) => {
        if (!swallowClick.current) return
        swallowClick.current = false
        event.stopPropagation()
      }}
    >
      <svg className="orbit-filter" aria-hidden="true">
        <filter id={blurId} x="0" width="1"><feGaussianBlur ref={blurRef} stdDeviation="0 0" /></filter>
      </svg>
      <div
        className="orbit-wheel"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={Math.max(0, count - 1)}
        aria-valuenow={now}
        aria-valuetext={items[now]?.label}
        style={rolling ? { filter: `url(#${blurId})` } : undefined}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={onKeyDown}
      >
        {Array.from({ length: total }, (_, index) => (
          <OrbitRow
            key={index}
            item={items[index % count]}
            index={index}
            total={total}
            rotation={rotation}
            limit={halfAngle + STEP_RAD}
            left={textStart - RADIUS}
            active={index === slot}
            onSelect={() => spin(target.current + Math.round(wrap(index - target.current, total)))}
          />
        ))}
      </div>
      <motion.button
        type="button"
        className="orbit-pointer"
        aria-label={rollLabel}
        title={rollLabel}
        disabled={still || count < 2}
        style={{ left: inset, rotate: tilt }}
        onClick={() => roll(mod(now + 1 + Math.floor(Math.random() * (count - 1)), count))}
      >
        <svg viewBox={`0 0 ${POINTER_W} ${POINTER_H}`} width={POINTER_W * SCALE} height={POINTER_H * SCALE} aria-hidden="true">
          <path d={`M1.2 0.6 L${POINTER_W - 0.6} ${POINTER_H / 2} L1.2 ${POINTER_H - 0.6} Q0 ${POINTER_H / 2} 1.2 0.6 Z`} />
        </svg>
      </motion.button>
      {children}
    </div>
  )
})

function OrbitRow({ item, index, total, rotation, limit, left, active, onSelect }: {
  item: OrbitListItem
  index: number
  total: number
  rotation: MotionValue<number>
  /** 离中间超过这个角度就看不见 */
  limit: number
  left: number
  active: boolean
  onSelect: () => void
}) {
  const transform = useTransform(rotation, (r) => `rotate(${wrap(index - r, total) * STEP_RAD}rad) translateX(${RADIUS}px)`)
  const visibility = useTransform(rotation, (r) => (Math.abs(wrap(index - r, total)) * STEP_RAD > limit ? 'hidden' : 'visible'))

  return (
    <motion.div className="orbit-row" aria-hidden="true" data-active={active || undefined} style={{ left, transform, visibility }} onClick={onSelect}>
      <i className="orbit-tick" style={{ left: -TICK_INSET * SCALE, width: (active ? TICK_ACTIVE : TICK) * SCALE }} />
      <i
        className="orbit-tick-minor"
        style={{
          left: -TICK_INSET * SCALE,
          width: TICK_MINOR * SCALE,
          // 绕转盘中心再转半格,落在两行中间
          transformOrigin: `${TICK_INSET * SCALE - RADIUS}px 50%`,
          transform: `rotate(${STEP_RAD / 2}rad)`,
        }}
      />
      <span className="orbit-label" style={active ? { transform: `translateX(${SHIFT}px)` } : undefined}>{item.label}</span>
      {item.meta !== undefined && <span className="orbit-meta" style={active ? { transform: `translateX(${SHIFT}px)` } : undefined}>{item.meta}</span>}
    </motion.div>
  )
}
