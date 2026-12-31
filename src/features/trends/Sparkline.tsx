import type { TrendsPoint } from './trendsProtocol'

/** 只看走势的小曲线,没有坐标轴。数据还没到时留着位置。 */
export function Sparkline({ points, index = 0, color }: { points?: TrendsPoint[]; index?: number; color: string }) {
  if (!points?.length) return <div className="trends-spark" data-loading={!points || undefined} aria-hidden="true" />
  const values = points.map((point) => point.values[index])
  const top = Math.max(...values, 1)
  // 画在 100×100 的格子里再拉伸;线宽不跟着拉伸
  const path = values.map((value, at) => `${((at / Math.max(1, values.length - 1)) * 100).toFixed(2)},${(97 - (value / top) * 94).toFixed(2)}`)
  return (
    <svg className="trends-spark" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={path.join(' ')} style={{ stroke: color }} />
    </svg>
  )
}
