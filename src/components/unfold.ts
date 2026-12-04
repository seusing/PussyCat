import { animate, type AnimationPlaybackControls, type Transition } from 'motion/react'

/**
 * 浮层从触发它的元素里长出来、收起时回到那里:同一块玻璃面变形,而不是关掉一个再弹出另一个
 * (vocabulary 的 Continuity transition)。玻璃面是 Hyalite,尺寸一变位移图就得重建,
 * 所以浮层一开始就是最终大小,只用 clip-path 从触发元素那一块开到整块。
 */

/** 浮层里的一块矩形,用浮层自己的坐标。 */
export type Box = { top: number; left: number; width: number; height: number }

/** clip-path: inset() 的上、右、下、左和圆角半径。 */
export type Inset = readonly [number, number, number, number, number]

/** vocabulary 演示用的 GSAP power3.inOut。 */
export const POWER3_IN_OUT: [number, number, number, number] = [0.77, 0, 0.175, 1]

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** 浮层里 box 那一块;超出浮层的部分夹到边上。 */
export function insetAround(box: Box, width: number, height: number, radius: number): Inset {
  return [
    clamp(box.top, 0, height),
    clamp(width - box.left - box.width, 0, width),
    clamp(height - box.top - box.height, 0, height),
    clamp(box.left, 0, width),
    radius,
  ]
}

/** target 在 panel 里的位置。 */
export function boxWithin(panel: HTMLElement, target: HTMLElement): Box {
  const outer = panel.getBoundingClientRect()
  const inner = target.getBoundingClientRect()
  return { top: inner.top - outer.top, left: inner.left - outer.left, width: inner.width, height: inner.height }
}

/** 元素的圆角半径,不超过高度的一半(胶囊按钮写的 999px 也就是半高)。 */
export function radiusOf(element: HTMLElement): number {
  const radius = Number.parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0
  return Math.min(radius, element.getBoundingClientRect().height / 2)
}

const css = ([top, right, bottom, left, radius]: Inset) => `inset(${top}px ${right}px ${bottom}px ${left}px round ${radius}px)`

// 每块浮层现在裁到哪里:收起时从这里接着收,展开到一半被打断也不跳
const shown = new WeakMap<HTMLElement, Inset>()

// clip-path 自己写:交给 motion 直接动元素的话,它在动画结束后还会再写一次终值,开完去不掉
function tween(panel: HTMLElement, from: Inset, to: Inset, transition: Transition, onComplete?: () => void) {
  shown.set(panel, from)
  panel.style.clipPath = css(from)
  return animate(0, 1, {
    ...transition,
    onUpdate: (progress) => {
      const inset = from.map((value, i) => value + (to[i] - value) * progress) as unknown as Inset
      shown.set(panel, inset)
      panel.style.clipPath = css(inset)
    },
    onComplete,
  })
}

/** 从 from 那一块开到整块;开完去掉 clip-path,整块窗口也会把玻璃面的外阴影裁掉。 */
export function unfold(panel: HTMLElement, from: Inset, radius: number, transition: Transition): AnimationPlaybackControls {
  return tween(panel, from, [0, 0, 0, 0, radius], transition, () => {
    shown.delete(panel)
    panel.style.clipPath = ''
  })
}

/** 从现在的样子收回 to 那一块。还在展开的那一段要先停掉。 */
export function fold(panel: HTMLElement, to: Inset, radius: number, transition: Transition): AnimationPlaybackControls {
  return tween(panel, shown.get(panel) ?? [0, 0, 0, 0, radius], to, transition)
}
