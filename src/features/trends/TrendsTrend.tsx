import { ArrowDown, ArrowUp } from 'lucide-react'
import { formatPercent } from './trendsFormat'
import type { Trend } from './trendsInsights'

/** 涨是绿的、跌是橙的,平稳或还不知道是灰的 */
export const trendColor = (trend: Trend | null | undefined) =>
  trend?.kind === 'up' || trend?.kind === 'new' ? 'var(--color-success)' : trend?.kind === 'down' ? 'var(--trends-series-2)' : 'var(--trends-quiet)'

export function trendLabel(trend: Trend | null | undefined): string {
  if (!trend) return '—'
  if ('change' in trend) return formatPercent(trend.change)
  return trend.kind === 'new' ? '新出现' : '几乎为零'
}

export function TrendArrow({ trend }: { trend: Trend | null | undefined }) {
  if (!trend || trend.kind === 'flat' || trend.kind === 'quiet') return null
  const Icon = trend.kind === 'down' ? ArrowDown : ArrowUp
  return <Icon className="trends-arrow" style={{ color: trendColor(trend) }} aria-hidden="true" />
}
