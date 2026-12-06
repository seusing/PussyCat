import { animate, type AnimationPlaybackControls, type Transition } from 'motion/react'

/**
 * Origin-aware animation(vocabulary.vikingz.me 的同名词条):浮层从打开它的按钮里长出来,收起时缩回去。
 * 原版是 gsap.from(popover, { y: 90, scale: .35, autoAlpha: 0, duration: .62, ease: 'back.out(1.8)', transformOrigin: '50% 100%' }),
 * 演示里按钮中心正好在浮层底边下方约 138px,原点在底边再从下方 90px 升上来,合起来就是绕按钮中心缩放。
 * 这里直接把 transform-origin 定在按钮中心,缩放、透明度、曲线和时长照原版:起步就快,冲过头约 7% 再落回来。
 * 只动 transform 和 opacity,两者都交给浏览器的合成线程播;浮层是普通毛玻璃(见 GlassMenu.css 的 .glass-origin)。
 */

/** 刚长出来时的大小,和原版一样从 0.35 开始。 */
export const ORIGIN_SCALE = 0.35

/** GSAP 的 back.out(overshoot):起步最快,冲过终点再回落。 */
export const backOut = (overshoot: number) => (t: number) => {
  const rest = 1 - t
  return 1 - rest * rest * ((overshoot + 1) * rest - overshoot)
}

// 透明度和缩放走同一条曲线,和原版的 autoAlpha 一样;冲过 1 的那段浏览器按 1 画
const GROW: Transition = { duration: 0.62, ease: backOut(1.8) }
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
    animate(panel, { opacity: [0, 1] }, GROW),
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
