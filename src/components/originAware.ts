import { animate, type AnimationPlaybackControls, type Transition } from 'motion/react'

/**
 * Origin-aware animation(vocabulary.vikingz.me 的同名词条):浮层从打开它的按钮里长出来,收起时缩回去。
 * transform-origin 定在按钮中心,整块连同里面的内容一起放大、淡入,第一帧就有内容,不会先出现一块空玻璃。
 * 只动 transform 和 opacity:浮层的尺寸不变,Hyalite 不用重建位移图;两者都交给浏览器的合成线程播,
 * 刚打开时主线程忙着画玻璃面也不会卡在小的那一帧。
 */

/** 刚长出来时的大小,和 vocabulary 的演示一样从 0.35 开始。 */
export const ORIGIN_SCALE = 0.35

// 演示里是 back.out:起步就快,末尾轻轻回弹。时长压短,一点就有反应
const GROW: Transition = { type: 'spring', visualDuration: 0.26, bounce: 0.22 }
const FADE_IN: Transition = { duration: 0.1, ease: 'easeOut' }
const SHRINK: Transition = { duration: 0.16, ease: [0.23, 1, 0.32, 1] }

const fromEdge = (edge: '0px' | '100%', offset: number) => (edge === '0px'
  ? `${offset}px`
  : `calc(100% ${offset < 0 ? '-' : '+'} ${Math.abs(offset)}px)`)

/**
 * 把 transform-origin 定在 trigger 的中心。浮层是 fixed 定位,offsetLeft/offsetTop 是布局位置,
 * 不受正在播的缩放影响。按离得近的那条边记:浮层贴着按钮那条边变高变宽时,原点还落在按钮上。
 */
export function aimAt(panel: HTMLElement, trigger: HTMLElement): void {
  const rect = trigger.getBoundingClientRect()
  const x = rect.left + rect.width / 2 - panel.offsetLeft
  const y = rect.top + rect.height / 2 - panel.offsetTop
  const width = panel.offsetWidth
  const height = panel.offsetHeight
  const originX = x > width / 2 ? fromEdge('100%', x - width) : fromEdge('0px', x)
  const originY = y > height / 2 ? fromEdge('100%', y - height) : fromEdge('0px', y)
  panel.style.transformOrigin = `${originX} ${originY}`
}

/** 从 trigger 里长出来;返回的动画都播完才算开好。 */
export function growFrom(panel: HTMLElement, trigger: HTMLElement): AnimationPlaybackControls[] {
  aimAt(panel, trigger)
  // 画第一帧前就缩小、透明,不先闪一下整块
  panel.style.opacity = '0'
  panel.style.transform = `scale(${ORIGIN_SCALE})`
  // 写成 transform 而不是 scale:motion 只把整条 transform 交给 WAAPI,scale 要靠主线程逐帧算
  return [
    animate(panel, { transform: [`scale(${ORIGIN_SCALE})`, 'scale(1)'] }, GROW),
    animate(panel, { opacity: [0, 1] }, FADE_IN),
  ]
}

/** 缩回 trigger 里;trigger 挪过位置就缩回它现在在的地方。 */
export function shrinkInto(panel: HTMLElement, trigger: HTMLElement): AnimationPlaybackControls[] {
  aimAt(panel, trigger)
  return [
    animate(panel, { transform: `scale(${ORIGIN_SCALE})` }, SHRINK),
    animate(panel, { opacity: 0 }, SHRINK),
  ]
}
