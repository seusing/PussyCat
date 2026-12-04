import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DeleteButton } from './DeleteButton'

const renderButton = (onConfirm = vi.fn()) => {
  const view = render(<DeleteButton label="删除笔记 灵感" title="删除笔记" confirmLabel="确认删除 灵感" onConfirm={onConfirm} />)
  return { ...view, onConfirm, bin: screen.getByRole('button', { name: '删除笔记 灵感' }) }
}

describe('DeleteButton', () => {
  it('点垃圾桶滑出 ✓ ✕,再点垃圾桶收回、不删', async () => {
    const { bin, onConfirm } = renderButton()
    expect(bin).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(bin)
    expect(bin).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: '确认删除 灵感' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '取消删除' })).toBeInTheDocument()

    fireEvent.click(bin)
    expect(bin).toHaveAttribute('aria-expanded', 'false')
    await waitFor(() => expect(screen.queryByRole('button', { name: '确认删除 灵感' })).not.toBeInTheDocument())
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('✕ 和 Esc 都算不删,焦点回到垃圾桶', async () => {
    const { bin, onConfirm } = renderButton()
    fireEvent.click(bin)
    fireEvent.click(screen.getByRole('button', { name: '取消删除' }))
    expect(bin).toHaveFocus()
    await waitFor(() => expect(screen.queryByRole('button', { name: '取消删除' })).not.toBeInTheDocument())

    fireEvent.click(bin)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(bin).toHaveAttribute('aria-expanded', 'false')
    await waitFor(() => expect(screen.queryByRole('button', { name: '取消删除' })).not.toBeInTheDocument())
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('按 ✓ 先画对勾,画完才确认;这期间再点垃圾桶不会重新展开', async () => {
    const { bin, onConfirm, container } = renderButton()
    fireEvent.click(bin)
    fireEvent.click(screen.getByRole('button', { name: '确认删除 灵感' }))
    expect(onConfirm).not.toHaveBeenCalled()
    expect(container.querySelector('.delete-button')).toHaveAttribute('data-status', 'deleted')

    fireEvent.click(bin)
    expect(bin).toHaveAttribute('aria-expanded', 'false')
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1), { timeout: 2000 })
  })

  it('对勾还没画完就被卸载,卸载时照样确认', () => {
    const { bin, onConfirm, unmount } = renderButton()
    fireEvent.click(bin)
    fireEvent.click(screen.getByRole('button', { name: '确认删除 灵感' }))
    expect(onConfirm).not.toHaveBeenCalled()
    act(() => unmount())
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })
})
