import { forwardRef, useId, type CSSProperties } from 'react'
import type { MascotAction } from './useMascotLife'
import './ZhuaMascot.css'

export type MascotVariant = 'app' | 'pet'
export type MascotMood = 'idle' | 'thinking' | 'sleeping'
export type MascotBadge = 'none' | 'done' | 'failed'
/** 眼神方向:x、y 都在 -1..1,(0, 0) 是正视。 */
export type Gaze = { x: number; y: number }

// 120×120 画布上的猫头:两只圆角尖耳(描边圆角)、宽脸尖下巴、两只向左倾斜的白眼
const EAR_LEFT = 'M22 52 L20 10 L52 34 Z'
const EAR_RIGHT = 'M98 52 L100 10 L68 34 Z'
const HEAD = 'M60 30 C84 30 102 40 106 60 C110 80 92 100 60 104 C28 100 10 80 14 60 C18 40 36 30 60 30 Z'
const EYE_TILT = -14
const EYES = [
  { className: 'zm-eye-l', cx: 44 },
  { className: 'zm-eye-r', cx: 76 },
] as const
const EYE_Y = 64

// 出场时向外迸开的粒子(burst 倒放)
const PARTICLES = Array.from({ length: 8 }, (_, index) => {
  const angle = (index / 8) * Math.PI * 2 + Math.PI / 8
  return {
    dx: Math.round(Math.cos(angle) * 56),
    dy: Math.round(Math.sin(angle) * 56),
    color: index % 2 === 0 ? '#4f8ff7' : '#b65ce6',
  }
})

/**
 * 爪爪:一整块蓝紫渐变的猫头,两只斜白眼(造型和动作参照 bloub)。只负责画,不安排时间:
 * 眨眼、动作、心情、提醒点和眼神都由 props 给,动画在 ZhuaMascot.css 里按 data-* 播放。
 * 桌面爪爪(variant="pet")多出思考的点、睡觉的 z、提醒点、感叹号眼、出场粒子和转圈的光环。
 */
export const ZhuaMascot = forwardRef<SVGSVGElement, {
  size?: number
  variant?: MascotVariant
  action?: MascotAction | null
  blink?: boolean
  mood?: MascotMood
  badge?: MascotBadge
  /** 正被拖着走 */
  held?: boolean
  gaze?: Gaze
  className?: string
  testId?: string
}>(function ZhuaMascot({
  size = 32,
  variant = 'app',
  action = null,
  blink = false,
  mood = 'idle',
  badge = 'none',
  held = false,
  gaze,
  className,
  testId,
}, ref) {
  const gradientId = `zhua-body-${useId().replace(/:/g, '')}`
  const body = `url(#${gradientId})`
  const pet = variant === 'pet'
  const style = { '--gx': gaze?.x ?? 0, '--gy': gaze?.y ?? 0 } as CSSProperties
  return (
    <svg
      ref={ref}
      className={className ? `zhua-mascot ${className}` : 'zhua-mascot'}
      viewBox="0 0 120 120"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      data-testid={testId}
      data-variant={variant}
      data-action={action ?? undefined}
      data-blink={blink || undefined}
      data-mood={mood}
      data-badge={badge}
      data-held={held || undefined}
      style={style}
    >
      <defs>
        <linearGradient id={gradientId} gradientUnits="userSpaceOnUse" x1="14" y1="8" x2="106" y2="110">
          <stop offset="0" stopColor="#4f8ff7" />
          <stop offset=".55" stopColor="#7c5cf5" />
          <stop offset="1" stopColor="#b65ce6" />
        </linearGradient>
      </defs>
      {pet && (
        <g className="zm-a zm-rings" fill="none" strokeWidth="2.5" strokeLinecap="round">
          <ellipse cx="60" cy="66" rx="62" ry="15" stroke="#b65ce6" transform="rotate(-12 60 66)" />
          <ellipse cx="60" cy="66" rx="54" ry="11" stroke="#4f8ff7" transform="rotate(9 60 66)" />
        </g>
      )}
      <g className="zm-a zm-pop">
        <g className="zm-a zm-body">
          <g fill={body} stroke={body} strokeWidth="10" strokeLinejoin="round">
            <path className="zm-a zm-ear-l" d={EAR_LEFT} />
            <path className="zm-a zm-ear-r" d={EAR_RIGHT} />
            <path d={HEAD} stroke="none" />
          </g>
          <g className="zm-a zm-face">
            <g className="zm-a zm-look">
              <g className="zm-a zm-eyes" fill="#fff">
                {EYES.map((eye) => (
                  <g key={eye.className} className={`zm-a ${eye.className}`}>
                    <ellipse cx={eye.cx} cy={EYE_Y} rx="5.5" ry="10" transform={`rotate(${EYE_TILT} ${eye.cx} ${EYE_Y})`} />
                  </g>
                ))}
              </g>
              <g className="zm-a zm-happy" fill="none" stroke="#fff" strokeWidth="4.6" strokeLinecap="round">
                <path d="M37 67 Q44 57 51 67" />
                <path d="M69 67 Q76 57 83 67" />
              </g>
              <g className="zm-a zm-closed" fill="none" stroke="#fff" strokeWidth="4.2" strokeLinecap="round">
                <path d="M37 65 Q44 71 51 65" />
                <path d="M69 65 Q76 71 83 65" />
              </g>
              {pet && (
                <g className="zm-a zm-alert" fill="#fff">
                  {EYES.map((eye) => (
                    <g key={eye.className} transform={`rotate(${EYE_TILT} ${eye.cx} ${EYE_Y})`}>
                      <rect x={eye.cx - 3.2} y="49" width="6.4" height="16" rx="3.2" />
                      <circle cx={eye.cx} cy="72.5" r="3.5" />
                    </g>
                  ))}
                </g>
              )}
            </g>
          </g>
          {pet && (
            <g className="zm-a zm-thinking" fill="#fff" stroke="#7c5cf5" strokeWidth="2">
              <circle cx="47" cy="19" r="4.4" />
              <circle cx="60" cy="14" r="4.4" />
              <circle cx="73" cy="19" r="4.4" />
            </g>
          )}
          {pet && <circle className="zm-a zm-badge" cx="104" cy="25" r="9" stroke="#fff" strokeWidth="2.5" />}
        </g>
        {pet && (
          <g className="zm-a zm-zzz" fill="none" stroke="#8b7cf6" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M92 14 h7 l-7 8 h7" />
            <path d="M103 2 h9 l-9 10 h9" />
            <path d="M115 -12 h11 l-11 12 h11" />
          </g>
        )}
      </g>
      {pet && (
        <g className="zm-a zm-burst">
          {PARTICLES.map((particle) => (
            <circle
              key={`${particle.dx},${particle.dy}`}
              cx="60"
              cy="64"
              r="4"
              fill={particle.color}
              style={{ '--dx': `${particle.dx}px`, '--dy': `${particle.dy}px` } as CSSProperties}
            />
          ))}
        </g>
      )}
    </svg>
  )
})
