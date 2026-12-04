import { act, render, renderHook, screen } from '@testing-library/react'
import { AppMascot } from './AppMascot'
import { useMascotLife } from './useMascotLife'

// motion 的偏好只在首次读取时缓存,所以单独成文件并直接替身 useReducedMotion。
vi.mock('motion/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('motion/react')>()),
  useReducedMotion: () => true,
}))

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('爪爪在减少动效时', () => {
  it('never blinks or plays an action on its own', () => {
    render(<AppMascot size={34} testId="mascot" />)
    for (let step = 0; step < 30; step += 1) {
      act(() => { vi.advanceTimersByTime(1_000) })
      expect(screen.getByTestId('mascot')).not.toHaveAttribute('data-action')
      expect(screen.getByTestId('mascot')).not.toHaveAttribute('data-blink')
    }
  })

  it('reports zero duration for requested actions so callers move on at once', () => {
    const { result } = renderHook(() => useMascotLife('pet'))
    let duration = -1
    act(() => { duration = result.current.play('leave') })
    expect(duration).toBe(0)
    expect(result.current.action).toBeNull()
  })
})
