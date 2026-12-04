import { act, fireEvent, render, screen } from '@testing-library/react'
import type { VkJobRow } from '../host/vkClient'
import { PET_ENTER_EVENT, PET_LEAVE_EVENT } from '../lib/desktopShell'
import { PetApp } from './PetApp'
import { usePet } from './petStore'

const shell = vi.hoisted(() => ({
  handlers: new Map<string, () => void>(),
  showMain: vi.fn(() => Promise.resolve()),
  openPetMenu: vi.fn(() => Promise.resolve()),
}))
const win = vi.hoisted(() => ({
  onMoved: vi.fn(() => Promise.resolve(() => {})),
  outerPosition: vi.fn(() => Promise.resolve({ x: 0, y: 0 })),
  setIgnoreCursorEvents: vi.fn(() => Promise.resolve()),
  startDragging: vi.fn(() => Promise.resolve()),
}))
const fetchVkJobs = vi.hoisted(() => vi.fn<() => Promise<VkJobRow[]>>())

vi.mock('../lib/desktopShell', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/desktopShell')>()),
  onShellEvent: (event: string, handler: () => void) => {
    shell.handlers.set(event, handler)
    return () => shell.handlers.delete(event)
  },
  showMain: shell.showMain,
  openPetMenu: shell.openPetMenu,
}))
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => win,
  // 光标远在屏幕另一头:不碰爪爪、不算有人在
  cursorPosition: () => Promise.resolve({ x: 5000, y: 5000 }),
}))
vi.mock('../host/vkClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../host/vkClient')>()),
  fetchVkJobs,
}))

const job = (status: string): VkJobRow => ({
  job_id: 'job-1',
  kind: 'request',
  status,
  submitted_at: '2026-12-04T10:00:00Z',
  finished_at: null,
  parent_job_id: null,
  cache_bypass: false,
})

// jsdom 没有 PointerEvent:fireEvent 会退回裸 Event、丢掉 button/clientX。借 MouseEvent 的字段。
class PointerEventStub extends MouseEvent {}
const view = window as unknown as { PointerEvent?: unknown }
const originalPointerEvent = view.PointerEvent

const mascot = () => screen.getByTestId('pet-mascot')
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0) })
const nextPoll = () => act(async () => { await vi.advanceTimersByTimeAsync(5_000) })

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  view.PointerEvent = PointerEventStub
  window.__OPENCLI_BOOT__ = { baseUrl: 'http://127.0.0.1:43117' }
  usePet.setState({ working: false, asleep: false, badge: 'none', away: false })
  shell.handlers.clear()
  fetchVkJobs.mockReset()
  fetchVkJobs.mockResolvedValue([])
})

afterEach(() => {
  vi.useRealTimers()
  view.PointerEvent = originalPointerEvent
  delete window.__OPENCLI_BOOT__
})

describe('PetApp', () => {
  it('thinks while a parse job is running', async () => {
    fetchVkJobs.mockResolvedValue([job('running')])
    render(<PetApp />)
    await flush()
    expect(fetchVkJobs).toHaveBeenCalledWith('http://127.0.0.1:43117')
    expect(mascot()).toHaveAttribute('data-mood', 'thinking')
  })

  it('pops a green dot when a running job finishes', async () => {
    fetchVkJobs.mockResolvedValueOnce([job('running')]).mockResolvedValue([job('done')])
    render(<PetApp />)
    await flush()
    await nextPoll()
    expect(mascot()).toHaveAttribute('data-mood', 'idle')
    expect(mascot()).toHaveAttribute('data-badge', 'done')
    expect(mascot()).toHaveAttribute('data-action', 'notify')
  })

  it('shows exclamation eyes and keeps a red dot when a job fails', async () => {
    fetchVkJobs.mockResolvedValueOnce([job('running')]).mockResolvedValue([job('failed')])
    render(<PetApp />)
    await flush()
    await nextPoll()
    expect(mascot()).toHaveAttribute('data-action', 'alert')
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
    expect(mascot()).not.toHaveAttribute('data-action', 'alert')
    expect(mascot()).toHaveAttribute('data-badge', 'failed')
  })

  it('shrinks away, clears the dot and opens the main window on click', async () => {
    usePet.setState({ badge: 'done' })
    render(<PetApp />)
    await flush()
    fireEvent.pointerDown(screen.getByTestId('pet'), { button: 0, buttons: 1, clientX: 80, clientY: 80 })
    fireEvent.pointerUp(screen.getByTestId('pet'), { button: 0, clientX: 80, clientY: 80 })
    expect(mascot()).toHaveAttribute('data-action', 'leave')
    expect(shell.showMain).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(350) })
    expect(shell.showMain).toHaveBeenCalledTimes(1)
    expect(mascot()).toHaveClass('is-away')
    expect(mascot()).toHaveAttribute('data-badge', 'none')
  })

  it('drags the window instead of opening the main window once the pointer moves', async () => {
    render(<PetApp />)
    await flush()
    const pet = screen.getByTestId('pet')
    fireEvent.pointerDown(pet, { button: 0, buttons: 1, clientX: 80, clientY: 80 })
    fireEvent.pointerMove(pet, { buttons: 1, clientX: 90, clientY: 84 })
    fireEvent.pointerUp(pet, { button: 0, clientX: 90, clientY: 84 })
    expect(win.startDragging).toHaveBeenCalledTimes(1)
    expect(mascot()).toHaveAttribute('data-held', 'true')
    await act(async () => { await vi.advanceTimersByTimeAsync(200) })
    expect(mascot()).not.toHaveAttribute('data-held')
    expect(mascot()).toHaveAttribute('data-action', 'land')
    expect(shell.showMain).not.toHaveBeenCalled()
  })

  it('opens the shell menu on right click', async () => {
    render(<PetApp />)
    await flush()
    fireEvent.contextMenu(screen.getByTestId('pet'))
    expect(shell.openPetMenu).toHaveBeenCalledTimes(1)
  })

  it('stops polling while hidden and starts over when shown again', async () => {
    fetchVkJobs.mockResolvedValue([job('running')])
    render(<PetApp />)
    await flush()
    act(() => shell.handlers.get(PET_LEAVE_EVENT)!())
    expect(mascot()).toHaveClass('is-away')
    const calls = fetchVkJobs.mock.calls.length
    await nextPoll()
    expect(fetchVkJobs).toHaveBeenCalledTimes(calls)

    // 收起期间落定的任务不再冒点:回来后重新起算
    fetchVkJobs.mockResolvedValue([job('done')])
    act(() => shell.handlers.get(PET_ENTER_EVENT)!())
    await flush()
    expect(mascot()).not.toHaveClass('is-away')
    expect(mascot()).toHaveAttribute('data-action', 'enter')
    expect(mascot()).toHaveAttribute('data-badge', 'none')
    expect(fetchVkJobs).toHaveBeenCalledTimes(calls + 1)
  })
})
