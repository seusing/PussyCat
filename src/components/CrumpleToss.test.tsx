import { render, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  CRUMPLE_STEPS, CrumpleToss, LAYERS, SEGMENTS, TOSS_STEPS, crumpleSegments, crumpleTossPose, flightTo,
} from './CrumpleToss'

const area = (points: [number, number][], width: number, height: number) => {
  const px = points.map(([x, y]) => [(x / 100) * width, (y / 100) * height])
  let sum = 0
  px.forEach(([x1, y1], i) => {
    const [x2, y2] = px[(i + 1) % px.length]
    sum += x1 * y2 - x2 * y1
  })
  return Math.abs(sum) / 2
}

describe('crumpleSegments', () => {
  it.each([
    [220, 260, 'a'],
    [180, 120, 'b'],
    [300, 300, 'c'],
  ])('%i×%i 的卡片切开后各块正好拼回整张(seed %s)', (width, height, seed) => {
    const pieces = crumpleSegments({ width, height, seed })
    expect(pieces).toHaveLength(SEGMENTS * LAYERS)
    const total = pieces.reduce((sum, piece) => sum + area(piece.clip, width, height), 0)
    expect(total).toBeCloseTo(width * height, 6)
  })

  it('同一个 seed 揉法相同,换 seed 就不同;随机度为 0 时不看 seed', () => {
    expect(crumpleSegments({ width: 200, height: 240, seed: 'x' })).toEqual(crumpleSegments({ width: 200, height: 240, seed: 'x' }))
    expect(crumpleSegments({ width: 200, height: 240, seed: 'x' })).not.toEqual(crumpleSegments({ width: 200, height: 240, seed: 'y' }))
    expect(crumpleSegments({ width: 200, height: 240, seed: 'x', randomness: 0 }))
      .toEqual(crumpleSegments({ width: 200, height: 240, seed: 'y', randomness: 0 }))
  })
})

describe('crumpleTossPose', () => {
  const flight = flightTo(300, 120)

  it('揉的几拍越揉越紧,原地不动', () => {
    const crush = Array.from({ length: CRUMPLE_STEPS }, (_, i) => crumpleTossPose(i, flight))
    expect(crush.map((pose) => pose.phase)).toEqual(Array(CRUMPLE_STEPS).fill('crumple'))
    expect(crush.map((pose) => pose.crush)).toEqual([0.25, 0.5, 0.75, 1])
    expect(crush.every((pose) => pose.x === 0 && pose.y === 0 && pose.opacity === 1)).toBe(true)
  })

  it('飞的几拍先抬高再落到落点,最后一拍变淡,之后就没了', () => {
    const toss = Array.from({ length: TOSS_STEPS }, (_, i) => crumpleTossPose(CRUMPLE_STEPS + i, flight))
    expect(toss.map((pose) => pose.phase)).toEqual(Array(TOSS_STEPS).fill('toss'))
    // 第一拍在起点和落点连线的上方
    expect(toss[0].y).toBeLessThan(flight.y * (toss[0].x / flight.x))
    const last = toss[TOSS_STEPS - 1]
    expect(last.x).toBeCloseTo(300)
    expect(last.y).toBeCloseTo(120)
    expect(last.opacity).toBeLessThan(1)
    expect(toss.slice(0, -1).every((pose) => pose.opacity === 1)).toBe(true)
    expect(crumpleTossPose(CRUMPLE_STEPS + TOSS_STEPS, flight).phase).toBe('gone')
  })
})

describe('CrumpleToss', () => {
  it('每块各放一份副本、原件不动,揉完飞完调 onGone 并移除', async () => {
    const source = document.createElement('div')
    source.className = 'card'
    source.textContent = '灵感'
    const onGone = vi.fn()
    const { container } = render(
      <CrumpleToss source={source} box={{ left: 10, top: 20, width: 200, height: 240 }} to={{ x: 600, y: 500 }} seed="t" onGone={onGone} />,
    )
    const copies = container.querySelectorAll('.crumple-toss-copy > .card')
    expect(copies).toHaveLength(SEGMENTS * LAYERS)
    expect(source.parentNode).toBeNull()
    expect(source.style.width).toBe('')

    await waitFor(() => expect(onGone).toHaveBeenCalledTimes(1), { timeout: 2000 })
    expect(container.querySelector('.crumple-toss')).toBeNull()
  })
})
