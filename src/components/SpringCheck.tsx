/*!
 * 勾选框。移植自 React Bits 的 Spring Check —— https://reactbits.dev/micro/spring-check
 * Copyright (c) 2026 David Haz
 * MIT + Commons Clause License Condition v1.0(见 README 的「致谢」)
 *
 * 一个 spring 同时带动方框从中心涨满(略微过冲)和画出对勾,对勾等方框涨过六成再画;鼠标点的才播,键盘切换直接到位。
 * 和原版不同:没有删除线,勾上后文字不变淡;整行是 label,里面留一个视觉上隐藏的原生 checkbox,
 * 角色、空格键和 aria 属性都由它提供;对勾的图形自己画。
 */
import { useEffect, useLayoutEffect, useRef, type LabelHTMLAttributes, type PointerEvent, type ReactNode } from 'react'
import { animate, useMotionValue, useMotionValueEvent, useReducedMotion } from 'motion/react'
import './SpringCheck.css'

const VISUAL_DURATION = 0.2
const BOUNCE = 0.2
const SWELL = 0.35
const TICK_PATH = 'M6 12.5l4 4L18 8'
// 对勾是白色圆头描边,起笔连圆头离中心约 4px;方块涨过六成才盖得住,早画就是小方块外面露一个白点
const TICK_FROM = 0.6

const clamp01 = (value: number) => Math.min(1, Math.max(0, value))
const zetaOf = (bounce: number) => (bounce <= 0 ? 1 : -Math.log(bounce) / Math.sqrt(Math.PI ** 2 + Math.log(bounce) ** 2))

/** spring 走到 t 时各部分的样子:方块缩放、整个框的鼓起、对勾描边的 dashoffset(1 是没画)。 */
export const readings = (t: number) => ({
  fill: `scale(${Math.max(t, 0)})`,
  box: `scale(${1 + SWELL * Math.max(0, t - 1)})`,
  tick: 1 - clamp01((t - TICK_FROM) / (1 - TICK_FROM)),
})

export type SpringCheckProps = Omit<LabelHTMLAttributes<HTMLLabelElement>, 'onChange'> & {
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
  /** 给原生 checkbox */
  'aria-describedby'?: string
  children: ReactNode
}

export function SpringCheck({
  checked, disabled = false, onChange, 'aria-describedby': describedBy, children, className, ...labelProps
}: SpringCheckProps) {
  const reduce = useReducedMotion()
  const t = useMotionValue(checked ? 1 : 0)
  const viaPointer = useRef(false)
  const instant = useRef(false)
  const rowRef = useRef<HTMLLabelElement>(null)
  const boxRef = useRef<HTMLSpanElement>(null)
  const fillRef = useRef<HTMLSpanElement>(null)
  const tickRef = useRef<SVGPathElement>(null)

  const write = (value: number) => {
    const r = readings(value)
    if (fillRef.current) fillRef.current.style.transform = r.fill
    if (boxRef.current) boxRef.current.style.transform = r.box
    if (tickRef.current) tickRef.current.style.strokeDashoffset = String(r.tick)
  }
  useMotionValueEvent(t, 'change', write)
  useLayoutEffect(() => {
    write(t.get())
  })

  useEffect(() => {
    const target = checked ? 1 : 0
    if (reduce || instant.current) {
      instant.current = false
      t.jump(target)
      return undefined
    }
    if (t.get() === target && t.getVelocity() === 0) return undefined
    const controls = animate(t, target, { type: 'spring', visualDuration: VISUAL_DURATION, bounce: 1 - zetaOf(BOUNCE) })
    return () => controls.stop()
  }, [checked, reduce, t])

  const release = () => {
    if (rowRef.current) delete rowRef.current.dataset.pressed
  }
  const onPointerDown = (event: PointerEvent<HTMLLabelElement>) => {
    labelProps.onPointerDown?.(event)
    if (event.button !== 0 || disabled) return
    viaPointer.current = true
    if (!reduce && rowRef.current) rowRef.current.dataset.pressed = ''
  }
  const cancel = () => {
    viaPointer.current = false
    release()
  }

  const r = readings(t.get())
  return (
    <label
      {...labelProps}
      ref={rowRef}
      className={`spring-check ${className ?? ''}`.trim()}
      onPointerDown={onPointerDown}
      onPointerUp={release}
      onPointerCancel={cancel}
      onPointerLeave={cancel}
    >
      <input
        type="checkbox"
        className="spring-check-input"
        checked={checked}
        disabled={disabled}
        aria-describedby={describedBy}
        onChange={(event) => {
          instant.current = !viaPointer.current
          viaPointer.current = false
          onChange(event.target.checked)
        }}
      />
      <span className="spring-check-press" aria-hidden="true">
        <span ref={boxRef} className="spring-check-box" style={{ transform: r.box }}>
          <span className="spring-check-ring" />
          <span ref={fillRef} className="spring-check-fill" style={{ transform: r.fill }} />
          <svg className="spring-check-tick" viewBox="0 0 24 24">
            <path ref={tickRef} d={TICK_PATH} pathLength={1} strokeDasharray={1} style={{ strokeDashoffset: r.tick }} />
          </svg>
        </span>
      </span>
      {children}
    </label>
  )
}
