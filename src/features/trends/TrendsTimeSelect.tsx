import { useEffect, useState } from 'react'
import { GlassSelect, type GlassOption } from '../../components/GlassMenu'
import { FIRST_DAY, addDays, dayOf, dayRange, isDay, type TrendsTime } from './trendsTime'

const CUSTOM = 'custom'

/** 时间范围:预设的几档,加「自定义」;选了自定义就在旁边选起止日期(按天)。 */
export function TrendsTimeSelect({ label, value, options, onChange }: {
  label: string
  value: TrendsTime
  options: readonly GlassOption[]
  onChange: (value: TrendsTime) => void
}) {
  const today = dayOf(new Date())
  const range = dayRange(value)
  return (
    <>
      <GlassSelect
        className="trends-select"
        aria-label={label}
        value={range ? CUSTOM : value}
        options={[...options, { value: CUSTOM, label: '自定义' }]}
        onChange={(next) => {
          if (next !== CUSTOM) onChange(next)
          else if (!range) onChange(`${addDays(today, -29)} ${today}`)
        }}
      />
      {range && (
        <span className="trends-dates">
          <DayInput label="开始日期" value={range.start} max={today} onChange={(start) => onChange(`${start} ${start > range.end ? start : range.end}`)} />
          –
          <DayInput label="结束日期" value={range.end} max={today} onChange={(end) => onChange(`${end < range.start ? end : range.start} ${end}`)} />
        </span>
      )}
    </>
  )
}

/** 键盘逐位输入日期时会经过「0002 年」这样的中间值,只有落在可选范围里才算数;离开时还原没输完的。 */
function DayInput({ label, value, max, onChange }: { label: string; value: string; max: string; onChange: (day: string) => void }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return (
    <input
      type="date"
      className="trends-date"
      aria-label={label}
      min={FIRST_DAY}
      max={max}
      value={draft}
      onChange={(event) => {
        const day = event.target.value
        setDraft(day)
        if (isDay(day) && day >= FIRST_DAY && day <= max) onChange(day)
      }}
      onBlur={() => setDraft(value)}
    />
  )
}
