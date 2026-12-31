import { formatShare } from './trendsFormat'

/** 横条里的一段,也是下面的一行;color 是样式里的颜色。 */
export type BreakdownPart = { id: number; label: string; ratio: number; color: string }

/** 占比卡:一条分段的横条,下面一行一段。能点的行(pickable)点一下只看它,再点看全部。 */
export function TrendsBreakdown({ title, parts, picked, onPick, pickable = () => false }: {
  title: string
  parts: BreakdownPart[]
  picked?: number
  onPick?: (id: number) => void
  pickable?: (id: number) => boolean
}) {
  const row = ({ label, ratio, color }: BreakdownPart) => (
    <>
      <i style={{ background: color }} aria-hidden="true" />
      <span>{label}</span>
      <strong>{formatShare(ratio)}</strong>
    </>
  )
  const faded = (id: number) => (picked !== undefined && picked !== id) || undefined
  return (
    <section className="trends-card trends-breakdown" aria-label={title}>
      <h3>{title}</h3>
      <div className="trends-stack" aria-hidden="true">
        {parts.map(({ id, label, ratio, color }) => (
          <span key={id} title={`${label} ${formatShare(ratio)}`} data-faded={faded(id)} style={{ flexGrow: ratio, background: color }} />
        ))}
      </div>
      <ul>
        {parts.map((part) => (
          <li key={part.id}>
            {pickable(part.id)
              ? <button type="button" className="trends-part" aria-pressed={part.id === picked} onClick={() => onPick?.(part.id)}>{row(part)}</button>
              : <div className="trends-part">{row(part)}</div>}
          </li>
        ))}
      </ul>
    </section>
  )
}
