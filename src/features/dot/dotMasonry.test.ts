import { describe, expect, it } from 'vitest'
import { cardHeight, coverRatio, masonry, wallColumns } from './dotMasonry'

describe('瀑布流', () => {
  it('按容器宽度排 2–4 列;量不到宽度排 3 列', () => {
    expect(wallColumns(0)).toBe(3)
    expect(wallColumns(300)).toBe(2)
    expect(wallColumns(500)).toBe(3)
    expect(wallColumns(648)).toBe(3)
    expect(wallColumns(830)).toBe(4)
    expect(wallColumns(1400)).toBe(4)
  })

  it('封面高宽比夹在 3:4 和 4:3 之间', () => {
    expect(coverRatio({ width: 1080, height: 1440 })).toBeCloseTo(4 / 3)
    expect(coverRatio({ width: 1080, height: 4000 })).toBeCloseTo(4 / 3)
    expect(coverRatio({ width: 4000, height: 1080 })).toBeCloseTo(3 / 4)
    expect(cardHeight(undefined)).toBeLessThan(cardHeight({ width: 1080, height: 1440 }))
  })

  it('每张卡片放进当前最矮的一列,记着原来的位置', () => {
    const heights = [1.6, 1, 1.2, 0.5, 1]
    const columns = masonry(heights, 3, (height) => height)
    expect(columns.map((column) => column.map(({ index }) => index))).toEqual([[0], [1, 3], [2, 4]])
    expect(masonry([], 2, () => 1)).toEqual([[], []])
  })
})
