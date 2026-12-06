import { afterEach, expect, it } from 'vitest'
import { ORIGIN_SCALE, aimAt, backOut, growFrom } from './originAware'

/** 布局:浮层在 (left, top),大小 width × height;按钮在 rect。 */
function layout(panelBox: { left: number; top: number; width: number; height: number }, rect: { left: number; top: number; width: number; height: number }) {
  const panel = document.createElement('div')
  const trigger = document.createElement('button')
  const values = { offsetLeft: panelBox.left, offsetTop: panelBox.top, offsetWidth: panelBox.width, offsetHeight: panelBox.height }
  for (const [key, value] of Object.entries(values)) Object.defineProperty(panel, key, { value })
  trigger.getBoundingClientRect = () => ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height, x: rect.left, y: rect.top, toJSON: () => rect })
  document.body.append(panel, trigger)
  return { panel, trigger }
}

afterEach(() => {
  document.body.innerHTML = ''
})

it('按钮在浮层下面(模型菜单开在药丸上方):原点按下边记,浮层往上变高时还落在药丸上', () => {
  const { panel, trigger } = layout({ left: 100, top: 500, width: 280, height: 200 }, { left: 100, top: 708, width: 150, height: 30 })
  aimAt(panel, trigger)
  expect(panel.style.transformOrigin).toBe('75px calc(100% + 23px)')
})

it('按钮压在浮层左上角(素材选择框盖住按钮往下开):原点按左边和上边记', () => {
  const { panel, trigger } = layout({ left: 400, top: 300, width: 392, height: 430 }, { left: 400, top: 300, width: 104, height: 32 })
  aimAt(panel, trigger)
  expect(panel.style.transformOrigin).toBe('52px 16px')
})

it('浮层右边放不下挪到按钮左边时,原点按右边记', () => {
  const { panel, trigger } = layout({ left: 100, top: 300, width: 300, height: 200 }, { left: 380, top: 320, width: 40, height: 20 })
  aimAt(panel, trigger)
  expect(panel.style.transformOrigin).toBe('calc(100% + 0px) 30px')
})

it('曲线和原版的 back.out(1.8) 逐点对得上:0.12s 已到 0.81 倍,0.354s 冲到 1.07 倍再落回', () => {
  const ease = backOut(1.8)
  // 原版演示 0.62s 的时间轴上读出来的缩放
  const scaleAt = (seconds: number) => ORIGIN_SCALE + (1 - ORIGIN_SCALE) * ease(seconds / 0.62)
  expect(scaleAt(0.06)).toBeCloseTo(0.6134, 3)
  expect(scaleAt(0.12)).toBeCloseTo(0.8064, 3)
  expect(scaleAt(0.354)).toBeCloseTo(1.0716, 3)
  expect(ease(0)).toBeCloseTo(0, 9)
  expect(ease(1)).toBe(1)
})

it('长出来之前就是缩小、透明的,第一帧不会闪出整块', () => {
  const { panel, trigger } = layout({ left: 0, top: 0, width: 200, height: 100 }, { left: 0, top: 0, width: 40, height: 20 })
  const controls = growFrom(panel, trigger)
  expect(panel.style.opacity).toBe('0')
  expect(panel.style.transform).toBe(`scale(${ORIGIN_SCALE})`)
  controls.forEach((control) => control.stop())
})
