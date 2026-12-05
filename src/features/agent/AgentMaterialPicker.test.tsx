import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { VkAgentMaterial } from '../../host/vkClient'
import { useAppStore } from '../../store/appStore'
import { rememberVkTaskNumbers, vkBatchNumberKey } from '../vk/taskUiState'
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

  // 空状态的按钮加完素材就没了:选择框先就地淡出,再把素材加进去
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(selectActiveConversation(useAgent.getState())?.materials).toEqual([
    { jobId: 'j1', title: '黄金走势', url: 'https://www.xiaohongshu.com/explore/j1', parser: 'dot', state: 'ready' },
    { jobId: 'j2', title: '面试技巧', url: 'https://www.xiaohongshu.com/explore/j2', parser: 'model', batchId: 'batch-2', state: 'ready' },
  ])
  expect(screen.getAllByTestId('agent-material').map((tag) => tag.textContent)).toEqual([
    expect.stringContaining('黄金走势'), expect.stringContaining('面试技巧'),
  ])
})

it('切到爪爪页、指针移到按钮上时先取最近的结果,打开时直接摆上,不先出现「读取中」', async () => {
  const fetchMock = stubMaterials()
  const listed = () => fetchMock.mock.calls.filter(([url]) => String(url).startsWith(`${BASE}/vk/v1/agent/materials`)).length
  useAppStore.setState({ activeModule: 'agent' })
  try {
    render(<AgentPanel />)
    expect(listed()).toBe(1)
    await waitFor(() => expect(useAgent.getState().recentMaterials).toHaveLength(2))

    const trigger = screen.getByRole('button', { name: '添加素材' })
    fireEvent.pointerEnter(trigger)
    expect(listed()).toBe(2)
    fireEvent.click(trigger)
    const dialog = screen.getByRole('dialog', { name: '添加素材' })
    expect(within(dialog).queryByText('读取中…')).not.toBeInTheDocument()
    expect(within(dialog).getAllByRole('checkbox').map((box) => box.closest('label')?.textContent)).toEqual([
      expect.stringContaining('黄金走势'), expect.stringContaining('面试技巧'),
    ])
    // 指针移上去时发的那个请求就是打开后要等的,不再另取
    await act(async () => {})
    expect(listed()).toBe(2)
  } finally {
    useAppStore.setState({ activeModule: 'commands' })
  }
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
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(screen.getByRole('button', { name: '添加素材' })).toHaveFocus()
})

it('选择框从按钮里展开,按钮这时让开;加完素材先加进对话,再收回被挤到新位置的按钮里', async () => {
  stubMaterials()
  useAgent.getState().addMaterials([{ jobId: 'j3', title: '已有的', url: 'u3', parser: 'dot' }])
  render(<AgentPanel />)
  const trigger = screen.getByTestId('agent-material-add')
  fireEvent.click(trigger)
  const dialog = screen.getByRole('dialog', { name: '添加素材' })
  expect(trigger).toHaveAttribute('data-unfolded')
  expect(trigger).toHaveAttribute('aria-expanded', 'true')

  const gold = await within(dialog).findByRole('checkbox', { name: /黄金走势/ })
  expect(gold.closest('label')).toHaveClass('spring-check')
  expect(dialog.querySelector('[class*="rule"], [class*="strike"]')).toBeNull()
  fireEvent.click(gold)
  expect(gold).toBeChecked()
  fireEvent.click(within(dialog).getByRole('button', { name: '添加' }))

  expect(screen.getAllByTestId('agent-material')).toHaveLength(2)
  expect(trigger).not.toHaveAttribute('data-unfolded')
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
})

it('素材标签和选择框的行里都不显示任务编号', async () => {
  stubMaterials()
  rememberVkTaskNumbers({ j1: 7, [vkBatchNumberKey('batch-2')]: 124 })
  useAgent.getState().addMaterials([{ jobId: 'j1', title: '黄金走势', url: 'u1', parser: 'dot' }])
  render(<AgentPanel />)
  expect(screen.getByTestId('agent-material')).not.toHaveTextContent('任务')

  fireEvent.click(screen.getByRole('button', { name: '添加素材' }))
  const dialog = screen.getByRole('dialog', { name: '添加素材' })
  await within(dialog).findByRole('checkbox', { name: /面试技巧/ })
  expect(dialog).not.toHaveTextContent('任务')
})

it('鼠标在一行上停 250ms 后弹出预览,写完整标题和摘要;开着时换行立刻切换,离开就收起', async () => {
  const excerpt = '黄金下跌是因为加息预期，什么时候反弹要看议息。'
  stubMaterials([material('j1', '黄金走势', { excerpt }), material('j2', '面试技巧')])
  render(<AgentPanel />)
  fireEvent.click(screen.getByRole('button', { name: '添加素材' }))
  const dialog = screen.getByRole('dialog', { name: '添加素材' })
  const goldRow = (await within(dialog).findByRole('checkbox', { name: /黄金走势/ })).closest('label')!
  const interviewRow = within(dialog).getByRole('checkbox', { name: /面试技巧/ }).closest('label')!

  fireEvent.mouseEnter(goldRow)
  expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  const card = await screen.findByRole('tooltip')
  expect(within(card).getByText('黄金走势')).toBeInTheDocument()
  expect(within(card).getByText(excerpt)).toBeInTheDocument()

  fireEvent.mouseEnter(interviewRow)
  expect(screen.getByRole('tooltip')).toHaveTextContent(/^面试技巧$/)

  fireEvent.mouseLeave(interviewRow.parentElement!)
  await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument())
})

it('键盘聚焦到勾选框也弹出预览;已在对话里的行在预览底部写原因', async () => {
  stubMaterials()
  useAgent.getState().addMaterials([{ jobId: 'j1', title: '黄金走势', url: 'u1', parser: 'dot' }])
  render(<AgentPanel />)
  fireEvent.click(screen.getByRole('button', { name: '添加素材' }))
  const dialog = screen.getByRole('dialog', { name: '添加素材' })
  const known = await within(dialog).findByRole('checkbox', { name: /黄金走势/ })
  const interview = within(dialog).getByRole('checkbox', { name: /面试技巧/ })

  act(() => interview.focus())
  expect(screen.getByRole('tooltip')).toHaveTextContent(/^面试技巧$/)
  expect(interview).toHaveAccessibleDescription('面试技巧')

  fireEvent.mouseEnter(known.closest('label')!)
  expect(screen.getByRole('tooltip')).toHaveTextContent('黄金走势已在这段对话里')
})

it('列表取不到时显示原因', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503, json: async () => ({ error: '解析引擎还没启动' }) }) as unknown as Response))
  render(<AgentPanel />)
  fireEvent.click(screen.getByRole('button', { name: '添加素材' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('解析引擎还没启动')
})
