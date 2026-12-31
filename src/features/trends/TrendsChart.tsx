import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { AreaSeries, ColorType, CrosshairMode, LineSeries, LineStyle, createChart, type UTCTimestamp } from 'lightweight-charts'
import { granularityOf, pointRangeLabel, valueAt } from './trendsFormat'
import type { TrendsPoint } from './trendsProtocol'

/** 第 index 个词或分类的颜色(TrendsPanel.css 的 --trends-series-1…5,按顺序固定,不随排名变);null 是「其余」的灰。 */
export const seriesColor = (index: number | null) => (index === null ? 'var(--trends-series-rest)' : `var(--trends-series-${index + 1})`)
export const keyStyle = (index: number | null) => ({ '--trends-key': seriesColor(index) }) as CSSProperties

const TOOLTIP_WIDTH = 220
const PARTIAL_NOTE = '还没统计完'

function readTheme(element: HTMLElement, count: number) {
  const style = getComputedStyle(element)
  const token = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback
  return {
    text: token('--color-fg-dim', '#9aa4b2'),
    grid: token('--color-hairline', 'rgb(255 255 255 / 7%)'),
    axis: token('--color-line', '#262c38'),
    surface: token('--color-panel', '#171a21'),
    series: Array.from({ length: count }, (_, index) => token(`--trends-series-${index + 1}`, '#338ced')),
  }
}

type Hover = { point: TrendsPoint; x: number; y: number }

/** 热度曲线:每个词一条线,纵轴固定 0–100;悬停时竖线对准最近的点,提示框列出这一点上每个词的热度。area:线下面带渐淡的底色。 */
export function TrendsChart({ keywords, points, area = false }: { keywords: string[]; points: TrendsPoint[]; area?: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState<Hover | null>(null)
  const granularity = useMemo(() => granularityOf(points), [points])
  const count = keywords.length

  useEffect(() => {
    const host = hostRef.current
    // 图表按 UTC 写时间;按小时和分钟的点挪成本地时间,轴上的钟点才对
    const axisTime = (point: TrendsPoint) =>
      (granularity === 'time' ? point.time - new Date(point.time * 1000).getTimezoneOffset() * 60 : point.time) as UTCTimestamp
    if (!host) return undefined
    const theme = readTheme(host, count)
    const api = createChart(host, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: theme.text, fontSize: 11 },
      grid: { vertLines: { visible: false }, horzLines: { color: theme.grid } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.06, bottom: 0.04 } },
      timeScale: { borderColor: theme.axis, fixLeftEdge: true, fixRightEdge: true, lockVisibleTimeRangeOnResize: true, timeVisible: granularity === 'time', secondsVisible: false },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: theme.axis, width: 1, style: LineStyle.Solid, labelVisible: false },
        horzLine: { visible: false, labelVisible: false },
      },
      handleScroll: false,
      handleScale: false,
      localization: { locale: 'zh-CN', dateFormat: 'yyyy-MM-dd' },
    })
    for (let index = 0; index < count; index += 1) {
      const color = theme.series[index]
      const options = {
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerRadius: 4,
        crosshairMarkerBorderWidth: 2,
        crosshairMarkerBorderColor: theme.surface,
        // 热度是 0–100 的整数
        priceFormat: { type: 'price', precision: 0, minMove: 1 },
        autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }),
      } as const
      const series = area
        ? api.addSeries(AreaSeries, { ...options, lineColor: color, topColor: `${color}4d`, bottomColor: `${color}0a` })
        : api.addSeries(LineSeries, { ...options, color })
      series.setData(points.map((point) => ({ time: axisTime(point), value: point.values[index] })))
    }
    api.timeScale().fitContent()
    const byTime = new Map(points.map((point) => [axisTime(point) as number, point]))
    api.subscribeCrosshairMove((param) => {
      const point = typeof param.time === 'number' ? byTime.get(param.time) : undefined
      setHover(point && param.point ? { point, x: param.point.x, y: param.point.y } : null)
    })
    return () => {
      setHover(null)
      api.remove()
    }
  }, [area, count, points, granularity])

  const width = hostRef.current?.clientWidth ?? 0
  const left = hover ? (hover.x + 16 + TOOLTIP_WIDTH > width ? Math.max(0, hover.x - 16 - TOOLTIP_WIDTH) : hover.x + 16) : 0

  return (
    <div className="trends-chart">
      <div ref={hostRef} className="trends-chart-canvas" data-testid="trends-chart" />
      {hover && (
        <div className="trends-tooltip" role="tooltip" style={{ left, top: Math.max(0, hover.y - 24), width: TOOLTIP_WIDTH }}>
          <div className="trends-tooltip-time">
            {pointRangeLabel(hover.point, granularity)}
            {hover.point.partial && <span>（{PARTIAL_NOTE}）</span>}
          </div>
          {keywords.map((word, index) => (
            <div key={word} className="trends-tooltip-row">
              <i className="trends-line-key" style={keyStyle(index)} aria-hidden="true" />
              <strong>{valueAt(hover.point, index)}</strong>
              <span>{word}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** 同一份走势的表格,新的在上。 */
export function TrendsTable({ keywords, points }: { keywords: string[]; points: TrendsPoint[] }) {
  const granularity = granularityOf(points)
  const rows = [...points].reverse()
  return (
    <div className="trends-table-scroll">
      <table className="trends-table">
        <thead>
          <tr>
            <th scope="col">时间</th>
            {keywords.map((word) => <th key={word} scope="col">{word}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((point) => (
            <tr key={point.time}>
              <th scope="row">{pointRangeLabel(point, granularity)}{point.partial && <span>（{PARTIAL_NOTE}）</span>}</th>
              {keywords.map((word, index) => <td key={word}>{valueAt(point, index)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** 多个词时,哪个颜色是哪个词。 */
export function TrendsLegend({ keywords }: { keywords: string[] }) {
  return (
    <ul className="trends-legend" aria-label="图例">
      {keywords.map((word, index) => (
        <li key={word}><i className="trends-line-key" style={keyStyle(index)} aria-hidden="true" />{word}</li>
      ))}
    </ul>
  )
}
