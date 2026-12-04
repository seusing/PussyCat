/*!
 * 删除键:原地确认,不弹对话框。移植自 Rare UI 的 Delete button —— https://www.rareui.com/components/deletebutton
 * Copyright (c) 2026 Swami Malode
 * MIT + Commons Clause License Condition v1.0 + Attribution(见 README 的「致谢」)
 *
 * 点垃圾桶,桶盖掀开、桶身往下收,旁边滑出 ✓ 和 ✕;✕、Esc 或再点垃圾桶都算不删,垃圾桶轻轻落回原位。
 * 按 ✓ 后垃圾桶的位置画出对勾。
 * 和原版不同:放在卡片右下角,所以 ✓ ✕ 往左滑出,整套左右镜像;尺寸按卡片缩小;
 * 对勾画完才调 onConfirm(原版按下就调),好让后面的删除动画接在对勾之后。
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  animate,
  AnimatePresence,
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useTransform,
  type Transition,
} from 'motion/react'
import './DeleteButton.css'

// 桶盖绕右端掀开(镜像后开口朝 ✓ ✕ 那边)
const HINGE = '21px 6px'
const LID_OPEN = 35
const WALL_TOP = 6
const WALL_TOP_OPEN = 13.5
const WALL_BASE = 20

const TILE = 30
const PANEL = 64
const HOLD = { deleted: 1400, kept: 600 }

const EASE = [0.32, 0.72, 0, 1] as const
const EASE_LID = [0.34, 1.1, 0.64, 1] as const

const WIDTH = { duration: 0.62, ease: EASE } as const
const LID = { duration: 0.6, ease: EASE_LID } as const
const WALL = { duration: 0.56, ease: EASE } as const
const IN = { duration: 0.44, ease: EASE, delay: 0.14 } as const
const OUT = { duration: 0.3, ease: EASE } as const
const TAP = { duration: 0.2, ease: EASE } as const
const SWAP = { duration: 0.22, ease: EASE } as const
const SETTLE = { duration: 0.45, ease: EASE } as const
const PRESS = { type: 'spring', stiffness: 520, damping: 18, mass: 0.5 } as const
const INSTANT = { duration: 0 } as const

// 垃圾桶淡出,对勾淡入的同时画出来,画完再停一拍
const CONFIRM_DELAY_MS = (SWAP.duration + SETTLE.duration) * 1000 + 120

const ICON = {
  viewBox: '0 0 24 24',
  fill: 'none',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const

const panelMotion = {
  hidden: { opacity: 0, x: 6, transition: OUT },
  shown: { opacity: 1, x: 0, transition: { ...IN, staggerChildren: 0.07 } },
}

const circleMotion = {
  hidden: { opacity: 0, scale: 0.9, transition: OUT },
  shown: { opacity: 1, scale: 1, transition: IN },
}

function Circle({ label, title, onClick, children }: {
  label: string
  title: string
  onClick: () => void
  children: ReactNode
}) {
  const reduced = useReducedMotion() ?? false
  return (
    <motion.div className="delete-button-slot" variants={reduced ? undefined : circleMotion}>
      <motion.button
        type="button"
        className="delete-button-circle"
        aria-label={label}
        title={title}
        onClick={onClick}
        whileHover={reduced ? undefined : { scale: 1.03 }}
        whileTap={reduced ? undefined : { scale: 0.84 }}
        transition={PRESS}
      >
        <svg {...ICON} width="11" height="11" stroke="currentColor" strokeWidth="3.5">
          {children}
        </svg>
      </motion.button>
    </motion.div>
  )
}

type Status = 'idle' | 'deleted' | 'kept'

export type DeleteButtonProps = {
  /** 垃圾桶的读屏名称 */
  label: string
  /** 垃圾桶的悬停提示 */
  title: string
  /** ✓ 的读屏名称 */
  confirmLabel: string
  /** 对勾画完后调;这之前组件被卸载的话,卸载时立刻调 */
  onConfirm: () => void
  className?: string
}

export function DeleteButton({ label, title, confirmLabel, onConfirm, className }: DeleteButtonProps) {
  const reduced = useReducedMotion() ?? false
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<Status>('idle')
  const trigger = useRef<HTMLButtonElement>(null)
  const timing = (transition: Transition) => (reduced ? INSTANT : transition)

  const top = useMotionValue(WALL_TOP)
  const wall = useTransform(top, (y) => WALL_BASE - y)
  const bin = useMotionTemplate`M19 ${top}v${wall}a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V${top}`
  const settle = useMotionValue(1)

  // 确认要等对勾画完才生效,用那时最新的 onConfirm
  const confirmRef = useRef(onConfirm)
  useLayoutEffect(() => {
    confirmRef.current = onConfirm
  })
  const pending = useRef<(() => void) | null>(null)
  useEffect(() => () => pending.current?.(), [])

  useEffect(() => {
    const walls = animate(top, open ? WALL_TOP_OPEN : WALL_TOP, reduced ? INSTANT : WALL)
    return () => walls.stop()
  }, [open, reduced, top])

  useEffect(() => {
    if (status === 'idle') return undefined
    const nudge = status === 'kept' && !reduced ? animate(settle, [1, 0.86, 1], SETTLE) : null
    const done = setTimeout(() => setStatus('idle'), HOLD[status])
    return () => {
      nudge?.stop()
      clearTimeout(done)
    }
  }, [status, reduced, settle])

  const resolve = (next: Exclude<Status, 'idle'>) => {
    setOpen(false)
    setStatus(next)
    trigger.current?.focus()
    if (next === 'kept') return
    if (reduced) {
      confirmRef.current()
      return
    }
    const timer = window.setTimeout(() => pending.current?.(), CONFIRM_DELAY_MS)
    pending.current = () => {
      pending.current = null
      window.clearTimeout(timer)
      confirmRef.current()
    }
  }

  // Esc 在哪儿按都算不删
  useEffect(() => {
    if (!open) return undefined
    const cancel = (event: KeyboardEvent) => {
      if (event.key === 'Escape') resolve('kept')
    }
    window.addEventListener('keydown', cancel)
    return () => window.removeEventListener('keydown', cancel)
  })

  return (
    <motion.div
      className={`delete-button ${className ?? ''}`.trim()}
      data-state={open ? 'open' : 'closed'}
      data-status={status}
      animate={{ width: open ? TILE + PANEL : TILE }}
      transition={timing(WIDTH)}
    >
      <motion.button
        ref={trigger}
        type="button"
        className="delete-button-trigger"
        aria-label={label}
        title={title}
        aria-expanded={open}
        onClick={() => {
          if (pending.current) return
          if (open) {
            resolve('kept')
            return
          }
          setStatus('idle')
          setOpen(true)
        }}
        whileTap={reduced ? undefined : { scale: 0.94 }}
        transition={TAP}
      >
        <AnimatePresence mode="wait" initial={false}>
          {status === 'deleted' ? (
            <motion.svg
              key="done"
              {...ICON}
              className="delete-button-done"
              width="16"
              height="16"
              strokeWidth="2.5"
              initial={{ opacity: 0, scale: 0.6 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.6 }}
              transition={timing(SWAP)}
            >
              <motion.path
                d="M4 12.5 9.5 18 20 7"
                initial={reduced ? undefined : { pathLength: 0 }}
                animate={reduced ? undefined : { pathLength: 1 }}
                transition={SETTLE}
              />
            </motion.svg>
          ) : (
            <motion.svg
              key="bin"
              {...ICON}
              className="delete-button-bin"
              width="16"
              height="16"
              stroke="currentColor"
              strokeWidth="2"
              style={{ scale: settle }}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={timing(SWAP)}
            >
              <motion.path d={bin} />
              <motion.g
                style={{ transformBox: 'view-box', transformOrigin: HINGE }}
                animate={{ rotate: open ? LID_OPEN : 0 }}
                transition={timing(LID)}
              >
                <path d="M3 6h18" />
                <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
              </motion.g>
            </motion.svg>
          )}
        </AnimatePresence>
      </motion.button>

      <AnimatePresence>
        {open && (
          <motion.div
            key="panel"
            className="delete-button-panel"
            variants={reduced ? undefined : panelMotion}
            initial="hidden"
            animate="shown"
            exit="hidden"
          >
            <span aria-hidden="true" className="delete-button-notch" />
            <Circle label={confirmLabel} title="确认删除" onClick={() => resolve('deleted')}>
              <path d="M4 12.5 9.5 18 20 7" className="delete-button-accent" />
            </Circle>
            <Circle label="取消删除" title="取消" onClick={() => resolve('kept')}>
              <path d="M6 6 18 18M18 6 6 18" />
            </Circle>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}
