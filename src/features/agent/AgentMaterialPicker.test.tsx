import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { VkAgentMaterial } from '../../host/vkClient'
import { AgentPanel } from './AgentPanel'
import { resetAgentForTests, selectActiveConversation, useAgent } from './agentStore'

const BASE = 'http://host.test'

const material = (jobId: string, title: string, patch: Partial<VkAgentMaterial> = {}): VkAgentMaterial => ({
  job_id: jobId, batch_id: null, title, url: `https://www.xiaohongshu.com/explore/${jobId}`, platform: 'xiaohongshu',
  parser: 'dot', finished_at: '2026-12-01T10:00:00Z', ...patch,
})

const RECENT = [material('j1', '黄金走势'), material('j2', '面试技巧', { parser: 'model', batch_id: 'batch-2' })]

/** 素材列表:没有关键词回最近完成的,有关键词只回标题里带它的。 */
function stubMaterials(items = RECENT) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const query = new URL(String(input)).searchParams.get('q') ?? ''
    const body = items.filter((item) => item.title.includes(query))
    return { ok: true, status: 200, json: async () => body } as unknown as Response
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

beforeEach(() => {
  resetAgentForTests()
  useAgent.setState({ baseUrl: BASE })
})
afterEach(() => {
  cleanup()
  resetAgentForTests()
})

it('打开列出最近完成的;按关键词搜;多选后「添加」进对话', async () => {
  const fetchMock = stubMaterials()
  render(<AgentPanel />)
  fireEvent.click(screen.getByRole('button', { name: '添加素材' }))
  const dialog = screen.getByRole('dialog', { name: '添加素材' })
  expect(within(dialog).getByText('读取中…')).toBeInTheDocument()

  const gold = await within(dialog).findByRole('checkbox', { name: /黄金走势/ })
  expect(fetchMock).toHaveBeenCalledWith(`${BASE}/vk/v1/agent/materials`, expect.anything())
  const add = within(dialog).getByRole('button', { name: '添加' })
  expect(add).toBeDisabled()
  fireEvent.click(gold)
  expect(add).toBeEnabled()

  fireEvent.change(within(dialog).getByRole('textbox', { name: '搜索解析结果' }), { target: { value: '面试' } })
  await waitFor(() => expect(within(dialog).queryByRole('checkbox', { name: /黄金走势/ })).not.toBeInTheDocument())
  expect(fetchMock).toHaveBeenLastCalledWith(`${BASE}/vk/v1/agent/materials?q=${encodeURIComponent('面试')}`, expect.anything())
  fireEvent.click(within(dialog).getByRole('checkbox', { name: /面试技巧/ }))
  fireEvent.click(add)

  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(selectActiveConversation(useAgent.getState())?.materials).toEqual([
    { jobId: 'j1', title: '黄金走势', url: 'https://www.xiaohongshu.com/explore/j1', parser: 'dot', state: 'ready' },
    { jobId: 'j2', title: '面试技巧', url: 'https://www.xiaohongshu.com/explore/j2', parser: 'model', batchId: 'batch-2', state: 'ready' },
  ])
  expect(screen.getAllByTestId('agent-material').map((tag) => tag.textContent)).toEqual([
    expect.stringContaining('黄金走势'), expect.stringContaining('面试技巧'),
  ])
})

it('已在对话里的勾上且不能改;搜不到时说没有找到;Esc 关掉', async () => {
  stubMaterials()
  useAgent.getState().addMaterials([{ jobId: 'j1', title: '黄金走势', url: 'u1', parser: 'dot' }])
  render(<AgentPanel />)
  fireEvent.click(screen.getByRole('button', { name: '添加素材' }))
  const dialog = screen.getByRole('dialog', { name: '添加素材' })

  const known = await within(dialog).findByRole('checkbox', { name: /黄金走势/ })
  expect(known).toBeChecked()
  expect(known).toBeDisabled()
  expect(within(dialog).getByRole('checkbox', { name: /面试技巧/ })).not.toBeChecked()

  fireEvent.change(within(dialog).getByRole('textbox', { name: '搜索解析结果' }), { target: { value: '不存在' } })
  expect(await within(dialog).findByText('没有找到')).toBeInTheDocument()

  fireEvent.keyDown(within(dialog).getByRole('textbox', { name: '搜索解析结果' }), { key: 'Escape' })
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

it('列表取不到时显示原因', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503, json: async () => ({ error: '解析引擎还没启动' }) }) as unknown as Response))
  render(<AgentPanel />)
  fireEvent.click(screen.getByRole('button', { name: '添加素材' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('解析引擎还没启动')
})
