import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { AgentComposer } from './AgentComposer'

const input = () => screen.getByTestId('agent-chat-input')

it('Enter 发送并清空，Shift+Enter 换行，输入法组字时不发送', () => {
  const onSend = vi.fn()
  render(<AgentComposer busy={false} answering={false} onSend={onSend} onStop={() => {}} />)
  fireEvent.change(input(), { target: { value: '  黄金还能涨吗  ' } })
  fireEvent.keyDown(input(), { key: 'Enter', shiftKey: true })
  fireEvent.keyDown(input(), { key: 'Enter', isComposing: true })
  expect(onSend).not.toHaveBeenCalled()

  fireEvent.keyDown(input(), { key: 'Enter' })
  expect(onSend).toHaveBeenCalledWith('黄金还能涨吗')
  expect(input()).toHaveValue('')
})

it('发送键左边是会动的爪爪', () => {
  render(<AgentComposer busy={false} answering={false} onSend={() => {}} onStop={() => {}} />)
  const mascot = screen.getByTestId('agent-composer-mascot')
  expect(mascot).toHaveClass('zhua-mascot')
  expect(mascot.compareDocumentPosition(screen.getByTestId('agent-chat-send')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})

it('发出去的字往上飘走，飘完就移除', async () => {
  render(<AgentComposer busy={false} answering={false} onSend={() => {}} onStop={() => {}} />)
  fireEvent.change(input(), { target: { value: '对比这几条' } })
  fireEvent.click(screen.getByRole('button', { name: '发送' }))
  expect(screen.getByTestId('agent-composer-flight')).toHaveTextContent('对比这几条')
  await waitFor(() => expect(screen.queryByTestId('agent-composer-flight')).not.toBeInTheDocument())
})

it('空着不能发；爪爪在答别的对话时发送键不可用并说明原因', () => {
  const { rerender } = render(<AgentComposer busy={false} answering={false} onSend={() => {}} onStop={() => {}} />)
  expect(screen.getByRole('button', { name: '发送' })).toBeDisabled()

  rerender(<AgentComposer busy answering={false} onSend={() => {}} onStop={() => {}} />)
  fireEvent.change(input(), { target: { value: '问' } })
  expect(screen.getByRole('button', { name: '发送' })).toBeDisabled()
  expect(screen.getByRole('button', { name: '发送' })).toHaveAttribute('title', '爪爪正在回答另一个对话')
})

it('在答这段对话时发送键换成停止键', () => {
  const onStop = vi.fn()
  render(<AgentComposer busy answering onSend={() => {}} onStop={onStop} />)
  expect(screen.queryByTestId('agent-chat-send')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '停止' }))
  expect(onStop).toHaveBeenCalledTimes(1)
})
