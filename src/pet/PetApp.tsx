import { useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react'
import { useReducedMotion } from 'motion/react'
import { cursorPosition, getCurrentWindow } from '@tauri-apps/api/window'
import { ZhuaMascot, type Gaze, type MascotMood } from '../components/mascot/ZhuaMascot'
import { driftGaze, gazeToward, sameGaze, useMascotLife } from '../components/mascot/useMascotLife'
import { fetchVkJobs } from '../host/vkClient'
import { PET_ENTER_EVENT, PET_LEAVE_EVENT, onShellEvent, openPetMenu, showMain } from '../lib/desktopShell'
import { nextBadge, readJobs, usePet } from './petStore'
import './pet.css'

const MASCOT_SIZE = 104
// 脸的中心在 viewBox(120×120)里的位置:眼神、点击范围、离光标多远都从这里算
const FACE_X = 60 / 120
const FACE_Y = 64 / 120
const JOBS_POLL_MS = 5_000
const CURSOR_POLL_MS = 80
// 以下距离是逻辑像素
/** 光标进了这个圈才算碰到爪爪;窗口其余透明的部分点击穿透到下面的窗口 */
const HIT_RADIUS = 50
/** 光标在这个范围里算有人在:不睡,睡着的醒过来 */
const NEAR_RADIUS = 300
/** 光标离这么远时眼睛转到头 */
const GAZE_REACH = 240
/** 再远就不跟着看了,自己漂 */
const GAZE_FOLLOW = 900
const SLEEP_AFTER_MS = 90_000
const POINTER_IDLE_MS = 3_000
const DRIFT_GAP_MS = [2_500, 4_500] as const
const DRAG_THRESHOLD_PX = 4
const DRAG_SETTLE_MS = 200
const CENTER: Gaze = { x: 0, y: 0 }

const between = ([min, max]: readonly [number, number]) => min + Math.random() * (max - min)
const warn = (what: string) => (error: unknown) => console.warn(`[pet] ${what} failed`, error)

/**
 * 桌面爪爪:主窗口最小化到托盘后留在桌面上的那只。隔几秒做个大动作,眼睛跟着光标,90 秒没人理就睡;
 * 有解析任务在跑时思考,任务完成冒绿点,失败先瞪感叹号眼再留红点。单击回到主窗口,拖动换位置,右键出菜单。
 */
export function PetApp() {
  // 壳注入的 Host 地址;浏览器预览里没有,只画不查
  const [baseUrl] = useState(() => window.__OPENCLI_BOOT__?.baseUrl)
  const { working, asleep, badge, away } = usePet()
  const mood: MascotMood = working ? 'thinking' : asleep ? 'sleeping' : 'idle'
  const { action, blink, play } = useMascotLife('pet', mood)
  const reduceMotion = useReducedMotion() === true
  const mascotRef = useRef<SVGSVGElement>(null)
  const [gaze, setGaze] = useState<Gaze>(CENTER)
  const [held, setHeld] = useState(false)
  const heldRef = useRef(false)
  // 窗口正被拖着走(startDragging 之后、松手之前)
  const draggingRef = useRef(false)
  const pressRef = useRef<{ x: number; y: number } | null>(null)
  const settleTimer = useRef(0)
  const leavingRef = useRef(false)
  const lastNearRef = useRef(Date.now())

  const enter = useCallback(() => {
    leavingRef.current = false
    lastNearRef.current = Date.now()
    usePet.setState({ away: false, asleep: false })
    play('enter')
  }, [play])

  // 第一次显示时自己出场;之后每次从托盘出来由壳发 pet://enter
  useEffect(() => { enter() }, [enter])

  useEffect(() => {
    if (!baseUrl) return undefined
    const offEnter = onShellEvent(PET_ENTER_EVENT, enter)
    const offLeave = onShellEvent(PET_LEAVE_EVENT, () => usePet.setState({ away: true, asleep: false, badge: 'none' }))
    return () => {
      offEnter()
      offLeave()
    }
  }, [baseUrl, enter])

  // 拖动时窗口一直在动;停下一会儿就算放下了
  const settle = useCallback(() => {
    window.clearTimeout(settleTimer.current)
    settleTimer.current = window.setTimeout(() => {
      heldRef.current = false
      setHeld(false)
      play('land')
    }, DRAG_SETTLE_MS)
  }, [play])

  useEffect(() => () => window.clearTimeout(settleTimer.current), [])

  // 显示期间查任务。每次出场重新起算:收起期间落定的任务,主窗口那边已经报过了。
  useEffect(() => {
    if (away || !baseUrl) return undefined
    let stopped = false
    let timer = 0
    let snapshot: Map<string, string> | null = null
    const tick = async () => {
      try {
        const update = readJobs(snapshot, await fetchVkJobs(baseUrl))
        if (stopped) return
        snapshot = update.snapshot
        if (update.working !== usePet.getState().working || update.outcome) {
          // 任务有动静就醒
          lastNearRef.current = Date.now()
          usePet.setState({ working: update.working, asleep: false })
        }
        if (update.outcome) {
          usePet.setState({ badge: nextBadge(usePet.getState().badge, update.outcome) })
          play(update.outcome === 'failed' ? 'alert' : 'notify')
        }
      } catch {
        // 查不到就什么都不改,下一轮再查
      }
      if (!stopped) timer = window.setTimeout(tick, JOBS_POLL_MS)
    }
    void tick()
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }, [away, baseUrl, play])

  // 显示期间看光标:眼神、点击穿透、醒和睡都靠它。光标坐标是屏幕物理像素。
  useEffect(() => {
    if (away || !baseUrl) return undefined
    const win = getCurrentWindow()
    let stopped = false
    let timer = 0
    let origin: { x: number; y: number } | null = null
    let inside: boolean | null = null
    let lastCursor: { x: number; y: number } | null = null
    let lastMoveAt = 0
    let driftAt = 0
    const apply = (next: Gaze) => setGaze((current) => (sameGaze(current, next) ? current : next))
    const moved = win.onMoved(({ payload }) => {
      origin = payload
      if (!draggingRef.current) return
      if (!heldRef.current) {
        heldRef.current = true
        setHeld(true)
      }
      settle()
    })
    win.outerPosition().then((position) => { origin ??= position }).catch(warn('outerPosition'))

    const tick = async () => {
      try {
        const cursor = await cursorPosition()
        const node = mascotRef.current
        if (stopped || !origin || !node) return
        const now = Date.now()
        const scale = window.devicePixelRatio || 1
        const rect = node.getBoundingClientRect()
        const faceX = origin.x + (rect.left + rect.width * FACE_X) * scale
        const faceY = origin.y + (rect.top + rect.height * FACE_Y) * scale
        const distance = Math.hypot(cursor.x - faceX, cursor.y - faceY) / scale

        let woke = false
        const pet = usePet.getState()
        if (distance <= NEAR_RADIUS) {
          lastNearRef.current = now
          if (pet.asleep) {
            usePet.setState({ asleep: false })
            play('stretch')
            woke = true
          }
        } else if (!pet.working && !pet.asleep && now - lastNearRef.current > SLEEP_AFTER_MS) {
          usePet.setState({ asleep: true })
        }

        // 只有爪爪本身接鼠标;拖动途中一直接着
        const nowInside = distance <= HIT_RADIUS || heldRef.current
        if (nowInside !== inside) {
          if (nowInside && inside === false && !woke && !leavingRef.current) play('excited')
          inside = nowInside
          win.setIgnoreCursorEvents(!nowInside).catch(warn('setIgnoreCursorEvents'))
        }

        if (!lastCursor || lastCursor.x !== cursor.x || lastCursor.y !== cursor.y) lastMoveAt = now
        lastCursor = cursor
        if (reduceMotion) {
          apply(CENTER)
        } else if (distance <= GAZE_FOLLOW && now - lastMoveAt < POINTER_IDLE_MS) {
          apply(gazeToward(faceX, faceY, cursor.x, cursor.y, GAZE_REACH * scale))
        } else if (now >= driftAt) {
          apply(driftGaze(Math.random))
          driftAt = now + between(DRIFT_GAP_MS)
        }
      } catch {
        // 取不到光标就等下一轮
      } finally {
        if (!stopped) timer = window.setTimeout(tick, CURSOR_POLL_MS)
      }
    }
    void tick()
    return () => {
      stopped = true
      window.clearTimeout(timer)
      void moved.then((unlisten) => unlisten())
    }
  }, [away, baseUrl, play, reduceMotion, settle])

  const leave = () => {
    if (leavingRef.current) return
    leavingRef.current = true
    window.setTimeout(() => {
      usePet.setState({ away: true, asleep: false, badge: 'none' })
      showMain().catch(warn('show_main'))
    }, play('leave'))
  }

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return
    pressRef.current = { x: event.clientX, y: event.clientY }
    draggingRef.current = false
  }

  const onPointerMove = (event: PointerEvent) => {
    if ((event.buttons & 1) === 0) {
      // 松开了(拖完窗口后网页收不到 pointerup,在这里收尾)
      pressRef.current = null
      draggingRef.current = false
      return
    }
    const press = pressRef.current
    if (!press || Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_THRESHOLD_PX) return
    pressRef.current = null
    draggingRef.current = true
    heldRef.current = true
    setHeld(true)
    settle()
    if (baseUrl) getCurrentWindow().startDragging().catch(warn('startDragging'))
  }

  const onPointerUp = (event: PointerEvent) => {
    if (event.button !== 0 || !pressRef.current) return
    pressRef.current = null
    leave()
  }

  const onContextMenu = (event: MouseEvent) => {
    event.preventDefault()
    if (baseUrl) openPetMenu().catch(warn('pet_menu'))
  }

  return (
    <div
      className="pet"
      data-testid="pet"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onContextMenu={onContextMenu}
    >
      <ZhuaMascot
        ref={mascotRef}
        size={MASCOT_SIZE}
        variant="pet"
        action={action}
        blink={blink}
        mood={mood}
        badge={badge}
        held={held}
        gaze={asleep ? CENTER : gaze}
        className={away ? 'is-away' : undefined}
        testId="pet-mascot"
      />
    </div>
  )
}
