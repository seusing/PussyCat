// 瀑布流:每张卡片放进当前最矮的一列(和小红书自己的发现页一样),读起来大体仍是从左到右、从上到下。
// 卡片高度按封面原图宽高估算:图片还没取回时卡片就已经占好位置,不会跳动。

// 小红书自己的卡片大约 170–240px 宽;回答区放 3–4 列
const MIN_CARD_WIDTH = 160
const GAP = 10
// 卡片里封面以外的部分(两行标题 + 作者一行)、没有封面时的摘录块,都按卡片宽度的倍数估
const TEXT_BLOCK = 0.36
const EXCERPT_BLOCK = 0.62

/** 容器多宽排几列:2–4 列,每列不窄于 MIN_CARD_WIDTH;量不到宽度时排 3 列。 */
export function wallColumns(width: number): number {
  if (!(width > 0)) return 3
  return Math.max(2, Math.min(4, Math.floor((width + GAP) / (MIN_CARD_WIDTH + GAP))))
}

/** 封面高宽比:竖图最高 4:3,横图最扁 3:4,超出的部分裁掉(小红书的卡片也这样)。 */
export function coverRatio(image: { width: number; height: number }): number {
  return Math.min(4 / 3, Math.max(3 / 4, image.height / image.width))
}

/** 一张卡片的估计高度(以卡片宽度为 1)。 */
export function cardHeight(cover: { width: number; height: number } | undefined): number {
  return (cover ? coverRatio(cover) : EXCERPT_BLOCK) + TEXT_BLOCK
}

/** 按「放进最矮的一列」把卡片分成几列;index 是卡片在原列表里的位置。 */
export function masonry<T>(items: readonly T[], columns: number, heightOf: (item: T) => number): Array<Array<{ item: T; index: number }>> {
  const result = Array.from({ length: columns }, () => [] as Array<{ item: T; index: number }>)
  const heights = new Array<number>(columns).fill(0)
  items.forEach((item, index) => {
    let target = 0
    for (let column = 1; column < columns; column += 1) {
      if (heights[column] < heights[target]) target = column
    }
    result[target].push({ item, index })
    heights[target] += heightOf(item)
  })
  return result
}
