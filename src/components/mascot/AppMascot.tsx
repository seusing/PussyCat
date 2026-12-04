import { useRef } from 'react'
import { ZhuaMascot } from './ZhuaMascot'
import { useMascotLife, usePointerGaze } from './useMascotLife'

/** 应用里的爪爪 logo(侧栏、启动页):自己眨眼、隔一阵做个小动作,眼睛跟着鼠标。 */
export function AppMascot({ size, className, testId }: { size: number; className?: string; testId?: string }) {
  const ref = useRef<SVGSVGElement>(null)
  const { action, blink } = useMascotLife('app')
  const gaze = usePointerGaze(ref)
  return <ZhuaMascot ref={ref} size={size} action={action} blink={blink} gaze={gaze} className={className} testId={testId} />
}
