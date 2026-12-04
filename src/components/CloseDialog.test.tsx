import { act, fireEvent, render, screen } from '@testing-library/react'
import { CLOSE_REQUESTED_EVENT } from '../lib/desktopShell'
import { CloseDialog } from './CloseDialog'

const shell = vi.hoisted(() => ({
  handlers: new Map<string, () => void>(),
  closeMain: vi.fn(() => Promise.resolve()),
}))

vi.mock('../lib/desktopShell', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/desktopShell')>()),
  onShellEvent: (event: string, handler: () => void) => {
    shell.handlers.set(event, handler)
    return () => shell.handlers.delete(event)
  },
  closeMain: shell.closeMain,
}))

const requestClose = () => act(() => shell.handlers.get(CLOSE_REQUESTED_EVENT)!())

beforeEach(() => {
  shell.handlers.clear()
  shell.closeMain.mockClear()
})

describe('CloseDialog', () => {
  it('opens when the shell asks, with 最小化到托盘 focused', () => {
    render(<CloseDialog />)
    expect(screen.queryByTestId('close-dialog')).not.toBeInTheDocument()
    requestClose()
    expect(screen.getByRole('dialog', { name: '关闭爪爪' })).toBeInTheDocument()
    expect(screen.getByTestId('close-dialog-tray')).toHaveFocus()
  })

  it('minimizes to tray without remembering by default', () => {
    render(<CloseDialog />)
    requestClose()
    fireEvent.click(screen.getByTestId('close-dialog-tray'))
    expect(shell.closeMain).toHaveBeenCalledWith('tray', false)
    expect(screen.queryByTestId('close-dialog')).not.toBeInTheDocument()
  })

  it('quits and remembers when 记住选择 is ticked', () => {
    render(<CloseDialog />)
    requestClose()
    fireEvent.click(screen.getByLabelText('记住选择'))
    fireEvent.click(screen.getByTestId('close-dialog-quit'))
    expect(shell.closeMain).toHaveBeenCalledWith('quit', true)
  })

  it('does nothing on Esc or a click outside, and starts unticked next time', () => {
    render(<CloseDialog />)
    requestClose()
    fireEvent.click(screen.getByLabelText('记住选择'))
    fireEvent.keyDown(screen.getByTestId('close-dialog-tray'), { key: 'Escape' })
    expect(screen.queryByTestId('close-dialog')).not.toBeInTheDocument()

    requestClose()
    expect(screen.getByLabelText('记住选择')).not.toBeChecked()
    fireEvent.click(screen.getByTestId('close-dialog').parentElement!)
    expect(screen.queryByTestId('close-dialog')).not.toBeInTheDocument()
    expect(shell.closeMain).not.toHaveBeenCalled()
  })
})
