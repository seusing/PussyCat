import { RotateCw } from 'lucide-react'
import { InlineLoader } from 'generative-loaders'
import { InfoTip } from '../../components/InfoTip'
import { useCharts } from './chartsStore'
import { momentLabel } from './trendsFormat'
import { useTrends } from './trendsStore'

export function FailureRow({ text, detail, onRetry, onChrome }: {
  text: string
  /** 放在 ⓘ 里的原文 */
  detail?: string
  onRetry: () => void
  /** 改用 Chrome 查 */
  onChrome?: () => void
}) {
  return (
    <div className="trends-failure" role="alert">
      <span>
        {text}
        {detail && <InfoTip label="详细信息"><p className="trends-failure-detail">{detail}</p></InfoTip>}
      </span>
      <button type="button" onClick={onRetry}>重试</button>
      {onChrome && <button type="button" onClick={onChrome}>用 Chrome 查</button>}
    </div>
  )
}

/** 图表没取到,或者正在用 Chrome 查。 */
export function ChartNotices() {
  const missed = useCharts((state) => state.failure)
  const running = useTrends((state) => state.running)
  const failure = useTrends((state) => state.failure)
  const { run } = useTrends.getState()
  if (running) {
    return (
      <div className="trends-status" role="status">
        <InlineLoader variant="spark" size={16} />
        {running.windowHidden ? 'Chrome 里的查询窗口被挡住了：点一下任务栏里的 Chrome，把它切到最前面' : '正在 Chrome 里打开 Google 趋势…'}
        <button type="button" className="trends-more" onClick={() => useTrends.getState().stop()}>停止</button>
      </div>
    )
  }
  if (failure) return <FailureRow text={failure.text} detail={failure.detail} onRetry={() => run(failure.query)} />
  if (missed) return <FailureRow text={missed.text} onRetry={() => useCharts.getState().retry()} onChrome={() => run(missed.piece.query)} />
  return null
}

export function TrendsFooter({ at, url, refreshing, onRefresh }: { at?: number; url: string; refreshing?: boolean; onRefresh?: () => void }) {
  const demo = useCharts((state) => state.demo)
  return (
    <footer className="trends-footer">
      <span>
        {demo ? '演示数据' : at !== undefined && `数据来自 Google 趋势 · ${momentLabel(at)} 更新`}
        {onRefresh && (
          <button type="button" className="trends-refresh" aria-label="重新取" title="重新取" disabled={refreshing} data-spinning={refreshing || undefined} onClick={onRefresh}>
            <RotateCw size={12} aria-hidden="true" />
          </button>
        )}
      </span>
      <a href={url} target="_blank" rel="noreferrer">在 Google 趋势里打开 ↗</a>
    </footer>
  )
}
