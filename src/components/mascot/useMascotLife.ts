import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { useReducedMotion } from 'motion/react'
import type { Gaze, MascotMood, MascotVariant } from './ZhuaMascot'

export type MascotAction =
  // 应用里
  | 'twitch-l' | 'twitch-r' | 'wink' | 'look' | 'hop' | 'happy'
  // 桌面爪爪的大动作
  | 'hop-big' | 'hop-double' | 'spin' | 'wiggle' | 'stretch'
  // 桌面爪爪对事件的反应
  | 'enter' | 'leave' | 'land' | 'excited' | 'notify' | 'alert'

/** 每个动作的时长(ms),与 ZhuaMascot.css 里对应动画的时长一致。 */
export const ACTION_MS: Record<MascotAction, number> = {
  'twitch-l': 600,
  'twitch-r': 600,
  wink: 700,
  look: 2200,
  hop: 900,
  happy: 1400,
  'hop-big': 1000,
  'hop-double': 1700,
  spin: 1200,
  wiggle: 1000,
  stretch: 2200,
  enter: 900,
  leave: 350,
  land: 500,
  excited: 700,
  notify: 1000,
  alert: 2000,
}

const ACTIONS: Record<MascotVariant, readonly MascotAction[]> = {
  app: ['twitch-l', 'twitch-r', 'wink', 'look', 'hop', 'happy'],
  pet: ['hop-big', 'hop-double', 'spin', 'wiggle', 'look', 'twitch-l', 'twitch-r', 'wink', 'stretch'],
}
// 思考时只做小动作:不跳、不转、不扭
const BIG_MOVES = new Set<MascotAction>(['hop', 'hop-big', 'hop-double', 'spin', 'wiggle', 'stretch'])
// 这些动作自己管眼睛,期间不眨眼
const EYE_ACTIONS = new Set<MascotAction>(['wink', 'happy', 'stretch', 'alert', 'enter', 'leave'])

// 两次动作之间的间隔(ms):应用里克制些,桌面上闹一点
const ACTION_GAP_MS: Record<MascotVariant, readonly [number, number]> = { app: [6000, 11000], pet: [3000, 6000] }
const BLINK_GAP_MS = [2500, 6000] as const
const BLINK_MS = 140
const DOUBLE_BLINK_GAP_MS = 120
const DOUBLE_BLINK_CHANCE = 0.2

/** 下一个随机动作;睡着时不动。rand 返回 [0, 1)。 */
export function nextAction(variant: MascotVariant, mood: MascotMood, rand: () => number): MascotAction | null {
  if (mood === 'sleeping') return null
  const pool = ACTIONS[variant].filter((action) => mood !== 'thinking' || !BIG_MOVES.has(action))
  return pool[Math.min(pool.length - 1, Math.floor(rand() * pool.length))] ?? null
}

export function nextActionDelay(variant: MascotVariant, rand: () => number): number {
  const [min, max] = ACTION_GAP_MS[variant]
  return min + rand() * (max - min)
}

function between([min, max]: readonly [number, number], rand: () => number): number {
  return min + rand() * (max - min)
}

/**
 * 爪爪的日常:隔一阵随机做个动作、隔几秒眨一次眼(两成连眨两下)。
 * play(action) 立刻插播一个动作(比如出场、被点),返回它的时长;减少动效时什么都不安排,play 返回 0。
 */
export function useMascotLife(variant: MascotVariant, mood: MascotMood = 'idle') {
  const reduceMotion = useReducedMotion() === true
  const [action, setAction] = useState<MascotAction | null>(null)
  const [blink, setBlink] = useState(false)
  const moodRef = useRef(mood)
  moodRef.current = mood
  const actionRef = useRef<MascotAction | null>(null)
  // 每次插播换一个 token,上一个动作的收尾计时器不会把新动作提前收掉
  const slot = useRef<{ token: number; timer: number | null }>({ token: 0, timer: null })

  const play = useCallback((next: MascotAction): number => {
    if (reduceMotion) return 0
    const current = slot.current
    if (current.timer !== null) window.clearTimeout(current.timer)
    const token = current.token + 1
    current.token = token
    actionRef.current = next
    setAction(next)
    current.timer = window.setTimeout(() => {
      if (slot.current.token !== token) return
      slot.current.timer = null
      actionRef.current = null
      setAction(null)
    }, ACTION_MS[next])
    return ACTION_MS[next]
  }, [reduceMotion])

  useEffect(() => {
    if (reduceMotion) return undefined
    let timer = 0
    const schedule = () => { timer = window.setTimeout(tick, nextActionDelay(variant, Math.random)) }
    const tick = () => {
      if (actionRef.current === null) {
        const next = nextAction(variant, moodRef.current, Math.random)
        if (next) play(next)
      }
      schedule()
    }
    schedule()
    return () => window.clearTimeout(timer)
  }, [variant, reduceMotion, play])

  useEffect(() => {
    if (reduceMotion) return undefined
    let timer = 0
    const close = (then: () => void) => {
      setBlink(true)
      timer = window.setTimeout(() => {
        setBlink(false)
        then()
      }, BLINK_MS)
    }
    const schedule = () => { timer = window.setTimeout(blinkOnce, between(BLINK_GAP_MS, Math.random)) }
    const blinkOnce = () => {
      const busy = actionRef.current !== null && EYE_ACTIONS.has(actionRef.current)
      if (moodRef.current === 'sleeping' || busy) {
        schedule()
        return
      }
      const twice = Math.random() < DOUBLE_BLINK_CHANCE
      close(() => {
        if (twice) timer = window.setTimeout(() => close(schedule), DOUBLE_BLINK_GAP_MS)
        else schedule()
      })
    }
    schedule()
    return () => {
      window.clearTimeout(timer)
      setBlink(false)
    }
  }, [reduceMotion])

  useEffect(() => () => {
    if (slot.current.timer !== null) window.clearTimeout(slot.current.timer)
  }, [])

  return { action, blink, play }
}

const CENTER: Gaze = { x: 0, y: 0 }
// 眼神按 0.05 取整,鼠标细微移动不必重画
const GAZE_STEP = 0.05
const quantize = (value: number) => Math.round(value / GAZE_STEP) * GAZE_STEP

/** 从 (fromX, fromY) 看向 (toX, toY):方向是光标的方向,离得越近越接近正视,reach 以外看到头。 */
export function gazeToward(fromX: number, fromY: number, toX: number, toY: number, reach: number): Gaze {
  const dx = toX - fromX
  const dy = toY - fromY
  const distance = Math.hypot(dx, dy)
  if (distance < 1) return CENTER
  const strength = Math.min(1, distance / reach)
  return { x: quantize((dx / distance) * strength), y: quantize((dy / distance) * strength) }
}

/** 没人理时眼神自己漂:四成回正,其余在半径 0.6 以内随便看。 */
export function driftGaze(rand: () => number): Gaze {
  if (rand() < 0.4) return CENTER
  const angle = rand() * Math.PI * 2
  const radius = 0.25 + rand() * 0.35
  return { x: quantize(Math.cos(angle) * radius), y: quantize(Math.sin(angle) * radius * 0.7) }
}

export const sameGaze = (a: Gaze, b: Gaze) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6

const POINTER_REACH_PX = 260
const POINTER_IDLE_MS = 3000
const DRIFT_GAP_MS = [2500, 4500] as const

/** 应用里的眼神:跟着窗口里的鼠标转;鼠标停下 3 秒后改成自己漂。减少动效时一直正视。 */
export function usePointerGaze(ref: RefObject<Element | null>): Gaze {
  const reduceMotion = useReducedMotion() === true
  const [gaze, setGaze] = useState<Gaze>(CENTER)
  useEffect(() => {
    if (reduceMotion) return undefined
    let frame = 0
    let driftTimer = 0
    let pointer: { x: number; y: number } | null = null
    let lastMove = 0
    const apply = (next: Gaze) => setGaze((current) => (sameGaze(current, next) ? current : next))
    const update = () => {
      frame = 0
      const node = ref.current
      if (!node || !pointer) return
      const rect = node.getBoundingClientRect()
      apply(gazeToward(rect.left + rect.width / 2, rect.top + rect.height / 2, pointer.x, pointer.y, POINTER_REACH_PX))
    }
    const onMove = (event: PointerEvent) => {
      pointer = { x: event.clientX, y: event.clientY }
      lastMove = Date.now()
      if (!frame) frame = window.requestAnimationFrame(update)
    }
    const drift = () => {
      if (Date.now() - lastMove > POINTER_IDLE_MS) apply(driftGaze(Math.random))
      driftTimer = window.setTimeout(drift, between(DRIFT_GAP_MS, Math.random))
    }
    window.addEventListener('pointermove', onMove)
    driftTimer = window.setTimeout(drift, between(DRIFT_GAP_MS, Math.random))
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.clearTimeout(driftTimer)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [ref, reduceMotion])
  return gaze
}
