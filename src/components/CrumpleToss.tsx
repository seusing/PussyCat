/*!
 * 把一个元素揉成纸团扔出去。几何、折痕明暗和定格节奏移植自 remocn 的 Crumple Toss ——
 * https://remocn.dev/docs/effects/crumple-toss · MIT © 2026 Remocn(许可全文见 README 的「致谢」)
 *
 * 不是把卡片藏起来、换一个纸团上去:卡片从中心切成一圈扇形,每块再按里外切成几层,每层各带一份
 * 卡片的副本、裁成自己那一块,一起往里折、转、缩,纸团就是卡片本身折出来的。每块折的时候带上亮面
 * 和暗面,越靠里越暗,所以纸团像真的揉过。动作是定格的:揉 4 拍、飞 5 拍,每拍之间不补间。
 * 和原版不同:原版是 Remotion 里按帧算、往画面外扔;这里按真实时间走拍子,沿抛物线落到 to 那一点
 * (回收站口),最后一拍变淡后消失。
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import './CrumpleToss.css'

const FLIGHT_SHRINK = 0.5
const EXIT_OPACITY = 0.4

const FOLD_TILT = 46
const WAD_REACH = 0.27
const WAD_SPREAD = 0.07
const ANGLE_JITTER = 0.22
const SCALE_SPREAD = 0.25
const LAYER_TILT_FLOOR = 0.45
const FACET_SIZE = 0.5
const FACET_CAP = 0.5

const TONE_PATTERN = [0, 1, 3, 1, 0, 2, 1, 2, 0]

const TONES = [
  { lit: 'rgba(255,255,255,0.66)', dark: 'rgba(255,255,255,0.18)' },
  { lit: 'rgba(255,255,255,0.30)', dark: 'rgba(38,36,44,0.10)' },
  { lit: 'rgba(255,255,255,0.08)', dark: 'rgba(38,36,44,0.20)' },
  { lit: 'rgba(38,36,44,0.06)', dark: 'rgba(38,36,44,0.30)' },
]

const LIGHT_ANGLE = -55
const CREASE_BLEND = 9

export const SEGMENTS = 9
export const LAYERS = 2
const RANDOMNESS = 0.6
const CRUSH_TO = 0.34
const SPIN = 220
export const CRUMPLE_STEPS = 4
export const TOSS_STEPS = 5
/** 每一拍停多久:原版 60 帧里的 3 帧 */
export const STEP_MS = 50

type Point = [number, number]

export type CrumpleSegment = {
  clip: Point[]
  origin: Point
  dx: number
  dy: number
  scale: number
  rotate: number
  tone: number
  crease: number
}

export type CrumplePose = {
  phase: 'crumple' | 'toss' | 'gone'
  crush: number
  scale: number
  rotate: number
  x: number
  y: number
  opacity: number
}

/** 纸团最后落点相对元素中心的位移;lift 是弧线顶点比直线高出多少。 */
export type Flight = { x: number; y: number; lift: number }

export type Box = { left: number; top: number; width: number; height: number }

const hash01 = (seed: string): number => {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  h = Math.imul(h ^ (h >>> 13), 2246822519)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

const hashRange = (seed: string, lo: number, hi: number): number => lo + hash01(seed) * (hi - lo)

const rayToEdge = (angle: number, halfWidth: number, halfHeight: number): Point => {
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const t = Math.min(halfWidth / (Math.abs(cos) || 1e-9), halfHeight / (Math.abs(sin) || 1e-9))
  return [cos * t, sin * t]
}

const normalize = (angle: number) => {
  const turn = Math.PI * 2
  return ((angle % turn) + turn) % turn
}

const shrinkToward = ([x, y]: Point, factor: number): Point => [x * factor, y * factor]

const averageOf = (points: Point[]): Point => [
  points.reduce((sum, p) => sum + p[0], 0) / points.length,
  points.reduce((sum, p) => sum + p[1], 0) / points.length,
]

/** 把 width × height 的卡片切成 segments 块扇形、每块 layers 层,算出每层的裁切形状和揉成团时去哪儿。 */
export function crumpleSegments(args: {
  width: number
  height: number
  segments?: number
  layers?: number
  crushTo?: number
  randomness?: number
  seed?: string
}): CrumpleSegment[] {
  const count = Math.max(3, Math.round(args.segments ?? SEGMENTS))
  const layers = Math.max(1, Math.round(args.layers ?? LAYERS))
  const crushTo = args.crushTo ?? CRUSH_TO
  const chaos = Math.min(1, Math.max(0, args.randomness ?? RANDOMNESS))
  const seed = args.seed ?? 'toss'
  const halfWidth = args.width / 2
  const halfHeight = args.height / 2
  const wad = Math.min(args.width, args.height) * crushTo

  const angles = Array.from(
    { length: count },
    (_, i) => (i / count) * Math.PI * 2 + hashRange(`${seed}:ang${i}`, -ANGLE_JITTER, ANGLE_JITTER) * chaos,
  )

  const corners: Point[] = [
    [halfWidth, halfHeight],
    [-halfWidth, halfHeight],
    [-halfWidth, -halfHeight],
    [halfWidth, -halfHeight],
  ]

  const toPercent = ([x, y]: Point): Point => [((x + halfWidth) / args.width) * 100, ((y + halfHeight) / args.height) * 100]

  const panels: CrumpleSegment[] = []

  angles.forEach((angle, i) => {
    const nextAngle = angles[(i + 1) % count] + (i === count - 1 ? Math.PI * 2 : 0)
    const from = rayToEdge(angle, halfWidth, halfHeight)
    const to = rayToEdge(nextAngle, halfWidth, halfHeight)

    const span = normalize(nextAngle - angle)
    const between = corners
      .map((corner): [Point, number] => [corner, normalize(Math.atan2(corner[1], corner[0]) - angle)])
      .filter(([, spanned]) => spanned > 0 && spanned < span)
      .sort((a, b) => a[1] - b[1])
      .map(([corner]) => corner)

    const rim: Point[] = [from, ...between, to]

    for (let layer = 0; layer < layers; layer++) {
      const inner = layer / layers
      const outer = (layer + 1) / layers
      const depth = (layer + 1) / layers
      const shape: Point[] = layer === 0
        ? [[0, 0], ...rim.map((point) => shrinkToward(point, outer))]
        : [
          ...rim.map((point) => shrinkToward(point, outer)),
          ...[...rim].reverse().map((point) => shrinkToward(point, inner)),
        ]

      const centroid = averageOf(shape)
      const extent = Math.max(...shape.map((point) => Math.hypot(point[0] - centroid[0], point[1] - centroid[1]))) || 1
      const key = `${seed}:${i}:${layer}`

      const reach = wad * (WAD_REACH * depth + hashRange(`${key}:reach`, -WAD_SPREAD, WAD_SPREAD) * chaos * depth)
      const heading = Math.atan2(centroid[1], centroid[0])

      panels.push({
        clip: shape.map(toPercent),
        origin: toPercent(centroid),
        dx: Math.cos(heading) * reach - centroid[0],
        dy: Math.sin(heading) * reach - centroid[1],
        scale: Math.min(FACET_CAP, (wad * FACET_SIZE) / extent)
          * (1 + hashRange(`${key}:size`, -SCALE_SPREAD, SCALE_SPREAD) * chaos),
        rotate: chaos === 0
          ? 0
          : hashRange(`${seed}:tilt${i}`, -FOLD_TILT, FOLD_TILT) * chaos * (LAYER_TILT_FLOOR + (1 - LAYER_TILT_FLOOR) * depth),
        tone: Math.min(TONES.length - 1, TONE_PATTERN[panels.length % TONE_PATTERN.length] + Math.ceil((1 - depth) * 2)),
        crease: 0.5 + hashRange(`${key}:crease`, -0.2, 0.2) * chaos,
      })
    }
  })

  return panels
}

/** 一块折面的亮面、折痕和暗面;渐变跟着折面的倾斜反向转,光源始终在同一边。 */
export function creaseShading(piece: Pick<CrumpleSegment, 'tone' | 'rotate' | 'crease'>, crush: number): string {
  const tone = TONES[piece.tone]
  const fold = piece.crease * 100
  const lit = Math.max(0, fold - CREASE_BLEND).toFixed(1)
  const dark = Math.min(100, fold + CREASE_BLEND).toFixed(1)
  const angle = (LIGHT_ANGLE - piece.rotate * crush).toFixed(1)
  return `linear-gradient(${angle}deg, ${tone.lit} 0%, ${tone.lit} ${lit}%, ${tone.dark} ${dark}%, ${tone.dark} 100%)`
}

/** 从 (0, 0) 扔到 (x, y) 的弧线该抬多高:远的抬得高一些。 */
export function flightTo(x: number, y: number): Flight {
  return { x, y, lift: Math.min(180, Math.max(48, Math.hypot(x, y) * 0.3)) }
}

/** 第 index 拍(从 0 数)的姿态。拍内不变,拍与拍之间直接跳。 */
export function crumpleTossPose(index: number, flight: Flight): CrumplePose {
  if (index < CRUMPLE_STEPS) {
    return { phase: 'crumple', crush: (Math.max(0, index) + 1) / CRUMPLE_STEPS, scale: 1, rotate: 0, x: 0, y: 0, opacity: 1 }
  }
  const pose = index - CRUMPLE_STEPS
  if (pose < TOSS_STEPS) {
    const t = (pose + 1) / TOSS_STEPS
    return {
      phase: 'toss',
      crush: 1,
      scale: 1 - FLIGHT_SHRINK * t,
      rotate: SPIN * t,
      x: flight.x * t,
      y: flight.y * t - 4 * flight.lift * t * (1 - t),
      opacity: t === 1 ? EXIT_OPACITY : 1,
    }
  }
  return { phase: 'gone', crush: 1, scale: 0, rotate: 0, x: 0, y: 0, opacity: 0 }
}

const polygon = (points: Point[]) => `polygon(${points.map(([x, y]) => `${x}% ${y}%`).join(', ')})`

/**
 * 开始时 source 应当已经从原处拿走了:这里在 box 的位置每块各放一份它的副本,马上开始揉。
 * 每一拍换一次姿态,最后一拍过去调 onGone。
 */
export function CrumpleToss({ source, box, to, seed, onGone }: {
  source: HTMLElement
  box: Box
  /** 纸团落点,视口坐标 */
  to: { x: number; y: number }
  seed: string
  onGone: () => void
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const pieces = useMemo(() => crumpleSegments({ width: box.width, height: box.height, seed }), [box.width, box.height, seed])
  const flight = flightTo(to.x - (box.left + box.width / 2), to.y - (box.top + box.height / 2))
  const [index, setIndex] = useState(0)
  const onGoneRef = useRef(onGone)
  useLayoutEffect(() => {
    onGoneRef.current = onGone
  })

  // 副本不归 React 管:每块的容器渲染成空的,挂上之后各塞一份
  useLayoutEffect(() => {
    rootRef.current?.querySelectorAll('.crumple-toss-copy').forEach((slot) => {
      const copy = source.cloneNode(true) as HTMLElement
      copy.style.width = '100%'
      copy.style.height = '100%'
      copy.style.margin = '0'
      slot.replaceChildren(copy)
    })
  }, [source, pieces])

  useEffect(() => {
    const start = performance.now()
    let frame = requestAnimationFrame(function tick() {
      const next = Math.floor((performance.now() - start) / STEP_MS)
      setIndex(next)
      if (next >= CRUMPLE_STEPS + TOSS_STEPS) {
        onGoneRef.current()
        return
      }
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [])

  const pose = crumpleTossPose(index, flight)
  if (pose.phase === 'gone') return null
  const c = pose.crush
  return (
    <div
      ref={rootRef}
      className="crumple-toss"
      data-phase={pose.phase}
      style={{
        left: box.left,
        top: box.top,
        width: box.width,
        height: box.height,
        opacity: pose.opacity,
        translate: `${pose.x}px ${pose.y}px`,
        rotate: `${pose.rotate}deg`,
        scale: `${pose.scale}`,
      }}
    >
      {pieces.map((piece, i) => (
        <div
          key={i}
          className="crumple-toss-piece"
          style={{
            clipPath: polygon(piece.clip),
            transformOrigin: `${piece.origin[0]}% ${piece.origin[1]}%`,
            translate: `${piece.dx * c}px ${piece.dy * c}px`,
            rotate: `${piece.rotate * c}deg`,
            scale: `${1 + (piece.scale - 1) * c}`,
            filter: c > 0 ? `drop-shadow(0 0 ${0.6 * c}px rgba(38,36,44,0.55))` : undefined,
          }}
        >
          <div className="crumple-toss-copy" />
          <div className="crumple-toss-shade" style={{ background: creaseShading(piece, c), opacity: c }} />
        </div>
      ))}
    </div>
  )
}
