import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '../../store/appStore'
import { AgentPanel } from './AgentPanel'
import type { AgentConversation, AgentTurn } from './agentHistory'
import { REFINE_QUESTION, resetAgentForTests, useAgent } from './agentStore'

const turn = (patch: Partial<AgentTurn>): AgentTurn => ({
  id: 't', question: '问', answer: '', state: 'done', step: '', materials: [], skipped: [], otherLinks: [],
  costCny: null, error: '', startedAt: 1, finishedAt: 2, ...patch,
})

const show = (conversation: AgentConversation, live: { turnId: string } | null = null) => useAgent.setState({
  conversations: [conversation],
  activeId: conversation.id,
  live: live && { conversationId: conversation.id, turnId: live.turnId, remoteId: 'turn-1' },
})

beforeEach(() => resetAgentForTests())
// 先卸载再清 store:清 store 会让还挂着的面板重渲染
afterEach(() => {
  cleanup()
  resetAgentForTests()
  useAppStore.setState({ activeModule: 'commands', vkFocusJob: undefined })
})

it('新对话:一句话加一个「添加素材」按钮,没有素材条', () => {
  render(<AgentPanel />)
  const empty = screen.getByTestId('agent-chat-empty')
  expect(empty.querySelectorAll('p')).toHaveLength(1)
  expect(empty).toHaveTextContent('挑几条解析结果，或贴小红书链接')
  expect(within(empty).getAllByRole('button').map((button) => button.textContent)).toEqual(['添加素材'])
  expect(screen.queryByTestId('agent-materials')).not.toBeInTheDocument()
})

it('只有一条素材时只能「提炼」;两条起才有「合成一篇」「对比观点」', () => {
  useAgent.getState().addMaterials([{ jobId: 'j1', title: '笔记甲', url: 'u1', parser: 'dot' }])
  render(<AgentPanel />)
  expect(screen.queryByTestId('agent-chat-empty')).not.toBeInTheDocument()
  const [tag] = screen.getAllByTestId('agent-material')
  expect(tag).toHaveTextContent('笔记甲')
  expect(tag).toHaveTextContent('点点')
  expect(screen.getByRole('button', { name: '提炼' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '合成一篇' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '对比观点' })).not.toBeInTheDocument()

  act(() => useAgent.getState().addMaterials([{ jobId: 'j2', title: '笔记乙', url: 'u2', parser: 'model' }]))
  expect(screen.getByRole('button', { name: '合成一篇' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '对比观点' })).toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: '移除 笔记甲' }))
  expect(screen.getAllByTestId('agent-material')).toHaveLength(1)
  expect(screen.queryByRole('button', { name: '合成一篇' })).not.toBeInTheDocument()
})

it('点「提炼」发预设问题并带上素材;在答时显示引擎报的步骤,可以停止', () => {
  useAgent.getState().addMaterials([{ jobId: 'j1', title: '笔记甲', url: 'u1', parser: 'dot' }])
  render(<AgentPanel />)
  fireEvent.click(screen.getByRole('button', { name: '提炼' }))

  // 另一个请求是素材卡片取摘要
  const [url, init] = vi.mocked(fetch).mock.calls.find(([input]) => /\/vk\/v1\/agent\/turns$/.test(String(input))) ?? []
  expect(String(url)).toMatch(/\/vk\/v1\/agent\/turns$/)
  expect(JSON.parse(String(init?.body))).toEqual({ question: REFINE_QUESTION, job_ids: ['j1'] })
  expect(screen.getByTestId('agent-thinking')).toHaveTextContent('爪爪正在想')
  expect(screen.getByRole('button', { name: '提炼' })).toBeDisabled()

  const live = useAgent.getState().live
  act(() => useAgent.setState((state) => ({
    conversations: state.conversations.map((conversation) => ({
      ...conversation,
      turns: conversation.turns.map((item) => (item.id === live?.turnId ? { ...item, step: '读取 1 条素材' } : item)),
    })),
  })))
  expect(screen.getByTestId('agent-thinking')).toHaveTextContent('读取 1 条素材')

  fireEvent.click(screen.getByTestId('agent-chat-stop'))
  expect(screen.getByTestId('agent-stopped')).toHaveTextContent('已停止')
  expect(screen.getByTestId('agent-chat-send')).toBeInTheDocument()
})

it('素材解析中、解析失败各有标记,失败的悬停看原因', () => {
  show({
    id: 'c1', title: '', createdAt: 1, updatedAt: 1, turns: [],
    materials: [
      { jobId: 'j1', title: 'https://xhslink.com/a', url: 'https://xhslink.com/a', parser: 'dot', state: 'parsing' },
      { jobId: 'j2', title: 'https://xhslink.com/b', url: 'https://xhslink.com/b', parser: 'dot', state: 'failed', error: '笔记已删除' },
    ],
  })
  render(<AgentPanel />)
  const [parsing, failed] = screen.getAllByTestId('agent-material')
  expect(parsing).toHaveTextContent('解析中')
  expect(failed).toHaveTextContent('解析失败')
  expect(failed).toHaveAttribute('title', '笔记已删除')
  // 解析失败的不算:剩一条能用的,只给「提炼」
  expect(screen.getByRole('button', { name: '提炼' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '合成一篇' })).not.toBeInTheDocument()
})

it('回答里的 [n] 是小标签:悬停看素材标题,点了去视频解析打开那条;没有对应素材的照原样显示', () => {
  show({
    id: 'c1', title: '', createdAt: 1, updatedAt: 1, materials: [],
    turns: [
      turn({ id: 't0', question: '第一问', answer: '先说结论' }),
      turn({
        id: 't1',
        answer: '结论[1][2]，另见[3]。`arr[1]` 不动',
        costCny: 0.02,
        materials: [
          { n: 1, jobId: 'j1', title: '笔记甲', url: 'u1', parser: 'dot' },
          { n: 2, jobId: 'j2', title: '笔记乙', url: 'u2', parser: 'model' },
        ],
      }),
    ],
  })
  render(<AgentPanel />)
  const first = screen.getByRole('button', { name: '素材 1：笔记甲' })
  expect(first).toHaveTextContent('1')
  expect(first).toHaveAttribute('title', '笔记甲')

  fireEvent.click(screen.getByRole('button', { name: '素材 2：笔记乙' }))
  expect(useAppStore.getState()).toMatchObject({ vkFocusJob: 'j2', activeModule: 'vk' })

  const [, answer] = screen.getAllByTestId('agent-answer')
  expect(answer).toHaveTextContent('另见[3]')
  expect(answer.querySelector('code')).toHaveTextContent('arr[1]')
  // 重新生成只在最后一问上;费用在动作行里,悬停才露出
  expect(screen.getAllByTestId('agent-regenerate')).toHaveLength(1)
  expect(screen.getByTestId('agent-cost')).toHaveTextContent('¥0.02')
})

it('只贴了其他平台的链接:这一问提示先去视频解析', () => {
  render(<AgentPanel />)
  fireEvent.change(screen.getByTestId('agent-chat-input'), { target: { value: 'https://www.bilibili.com/video/BV1' } })
  fireEvent.click(screen.getByTestId('agent-chat-send'))
  expect(screen.getByTestId('agent-other-links')).toHaveTextContent('1 条链接不是小红书的，先在视频解析里解析，再加成素材')
  expect(screen.getByTestId('agent-other-links')).toHaveAttribute('title', 'https://www.bilibili.com/video/BV1')
  expect(fetch).not.toHaveBeenCalled()
})
