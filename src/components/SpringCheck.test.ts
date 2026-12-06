import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import { readings } from './SpringCheck'

// 方框 16px,对勾的 svg 13px 居中:起笔点在中心左边 3.25px,圆头半径 0.8125px,再留半个像素给抗锯齿
const TICK_REACH = 3.25 + 0.8125 + 0.5
// 方块绕中心缩放,半宽是 8t px
const fillHalf = (t: number) => 8 * Math.max(t, 0)

it('方块盖住对勾起笔的圆头才开始画对勾:勾上的头几帧、取消的末几帧和回弹那一下都不露白点', () => {
  // spring 冲过头的范围:勾上冲到约 1.2,取消冲到约 -0.2 再弹回 0.04
  for (let i = -25; i <= 125; i += 1) {
    const t = i / 100
    if (readings(t).tick < 1) expect(fillHalf(t), `t=${t}`).toBeGreaterThanOrEqual(TICK_REACH)
  }
})

it('勾上时对勾画全,冲过头时也是全的;没勾时一点不画', () => {
  expect(readings(1).tick).toBe(0)
  expect(readings(1.2).tick).toBe(0)
  expect(readings(0).tick).toBe(1)
  expect(readings(-0.2).tick).toBe(1)
})

it('隐藏的原生 checkbox 待在自己那一行里,跟着滚动列表一起裁剪和滚动', () => {
  const css = readFileSync(resolve(import.meta.dirname, 'SpringCheck.css'), 'utf8')
  // 它是绝对定位的。行不是定位元素时,它按外面 fixed 的选择框定位、不受列表裁剪:
  // 40 行时选择框的 scrollHeight 量出 1300px,选择框被顶到窗口最上面;Tab 到下面的行时滚的是整个选择框
  expect(css).toMatch(/\.spring-check\s*\{[^}]*position:\s*relative/)
})
