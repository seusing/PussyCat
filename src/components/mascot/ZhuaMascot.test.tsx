import { render, screen } from '@testing-library/react'
import { ZhuaMascot } from './ZhuaMascot'
import { gazeToward, nextAction } from './useMascotLife'

const sequence = (count: number) => Array.from({ length: count }, (_, index) => () => (index + 0.5) / count)

describe('ZhuaMascot', () => {
  it('gives every mascot on the page its own gradient', () => {
    render(
      <>
        <ZhuaMascot testId="one" />
        <ZhuaMascot testId="two" variant="pet" />
      </>,
    )
    const ids = ['one', 'two'].map((testId) => screen.getByTestId(testId).querySelector('linearGradient')!.id)
    expect(new Set(ids).size).toBe(2)
    for (const [index, testId] of ['one', 'two'].entries()) {
      const head = screen.getByTestId(testId).querySelector('path:not(.zm-a)')!
      expect(head.parentElement).toHaveAttribute('fill', `url(#${ids[index]})`)
    }
  })

  it('draws the desktop extras only for the pet', () => {
    render(
      <>
        <ZhuaMascot testId="app" />
        <ZhuaMascot testId="pet" variant="pet" mood="thinking" badge="failed" />
      </>,
    )
    expect(screen.getByTestId('app').querySelector('.zm-thinking, .zm-badge, .zm-alert, .zm-zzz')).toBeNull()
    const pet = screen.getByTestId('pet')
    expect(pet.querySelector('.zm-thinking')).not.toBeNull()
    expect(pet).toHaveAttribute('data-mood', 'thinking')
    expect(pet).toHaveAttribute('data-badge', 'failed')
  })
})

describe('nextAction', () => {
  const picks = (variant: 'app' | 'pet', mood: 'idle' | 'thinking' | 'sleeping') =>
    new Set(sequence(40).map((rand) => nextAction(variant, mood, rand)))

  it('picks from the small app pool inside the app', () => {
    expect(picks('app', 'idle')).toEqual(new Set(['twitch-l', 'twitch-r', 'wink', 'look', 'hop', 'happy']))
  })

  it('skips jumps, spins and wiggles while thinking', () => {
    const pool = picks('pet', 'thinking')
    expect(pool).toEqual(new Set(['look', 'twitch-l', 'twitch-r', 'wink']))
    expect(picks('pet', 'idle')).toContain('hop-big')
  })

  it('does nothing while sleeping', () => {
    expect(picks('pet', 'sleeping')).toEqual(new Set([null]))
  })
})

describe('gazeToward', () => {
  it('looks toward the cursor, harder the farther it is up to the reach', () => {
    expect(gazeToward(0, 0, 0, 0, 100)).toEqual({ x: 0, y: 0 })
    expect(gazeToward(0, 0, 50, 0, 100)).toEqual({ x: 0.5, y: 0 })
    expect(gazeToward(0, 0, 0, -400, 100)).toEqual({ x: 0, y: -1 })
  })
})
