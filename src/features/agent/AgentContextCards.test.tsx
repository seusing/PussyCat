import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { VkAgentMaterial } from '../../host/vkClient'
import { useAppStore } from '../../store/appStore'
import { AgentPanel } from './AgentPanel'
import type { AgentConversation, AgentTurn } from './agentHistory'
import { resetAgentForTests, useAgent } from './agentStore'

const BASE = 'http://host.test'

const row = (jobId: string, patch: Partial<VkAgentMaterial> = {}): VkAgentMaterial => ({
  job_id: jobId, batch_id: null, title: jobId, url: `https://www.xiaohongshu.com/explore/${jobId}`, platform: 'xiaohongshu',
  parser: 'dot', finished_at: '2026-12-01T10:00:00Z', ...patch,
})

const turn = (patch: Partial<AgentTurn>): AgentTurn => ({
  id: 't', question: '问', answer: '答', state: 'done', step: '', materials: [], skipped: [], otherLinks: [],
  costCny: null, error: '', startedAt: 1, finishedAt: 2, ...patch,
})

const show = (conversation: Partial<AgentConversation>) => useAgent.setState({
  conversations: [{ id: 'c1', title: '', createdAt: 1, updatedAt: 1, materials: [], turns: [], ...conversation }],
  activeId: 'c1',
})

/** 引擎按 job_ids 回这些行(只回问到的);别的请求挂起。 */
function stubDetails(rows: VkAgentMaterial[]) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input))
    if (!url.pathname.endsWith('/agent/materials')) return new Promise<Response>(() => {})
    const ids = (url.searchParams.get('job_ids') ?? '').split(',')
    return { ok: true, status: 200, json: async () => rows.filter((item) => ids.includes(item.job_id)) } as unknown as Response
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const detailCalls = (fetchMock: ReturnType<typeof stubDetails>) => fetchMock.mock.calls
  .map(([input]) => new URL(String(input)).searchParams.get('job_ids'))
  .filter((ids): ids is string => ids !== null)

beforeEach(() => {
  resetAgentForTests()
  useAgent.setState({ baseUrl: BASE })
})
afterEach(() => {
  cleanup()
  resetAgentForTests()
  useAppStore.setState({ activeModule: 'commands', vkFocusJob: undefined })
})

it('对话的素材在最上面排成卡片:标题、字数、笔记开头;标签点了去视频解析看那条', async () => {
  const fetchMock = stubDetails([
    row('j1', { excerpt: '黄金下跌是因为加息预期。', chars: 3412 }),
    row('j2', { parser: 'model', excerpt: '面试前准备三件事。', chars: 860 }),
  ])
  act(() => useAgent.getState().addMaterials([
    { jobId: 'j1', title: '黄金走势', url: 'u1', parser: 'dot' },
    { jobId: 'j2', title: '面试技巧', url: 'u2', parser: 'model' },
  ]))
  render(<AgentPanel />)

  const context = screen.getByRole('region', { name: '素材' })
  expect(within(context).getByText('2')).toBeInTheDocument()
  const [gold, interview] = within(context).getAllByTestId('agent-context-card')
  expect(gold).toHaveTextContent('黄金走势')
  expect(gold).toHaveTextContent('点点速览')
  expect(interview).toHaveTextContent('模型解析')
  expect(await within(gold).findByText('黄金下跌是因为加息预期。')).toBeInTheDocument()
  expect(gold).toHaveTextContent('3,412 字')
  expect(interview).toHaveTextContent('860 字')
  // 一次取齐,摘要到了不再取
  expect(detailCalls(fetchMock)).toEqual(['j1,j2'])

  fireEvent.click(within(interview).getByRole('button', { name: '在视频解析里看 面试技巧' }))
  expect(useAppStore.getState()).toMatchObject({ vkFocusJob: 'j2', activeModule: 'vk' })
})

it('解析中、解析失败的素材卡片写状态,不去取摘要;旧引擎不给字数时不写字数', async () => {
  const fetchMock = stubDetails([row('j3', { excerpt: '能用的一条。' })])
  show({
    materials: [
      { jobId: 'j1', title: 'https://xhslink.com/a', url: 'https://xhslink.com/a', parser: 'dot', state: 'parsing' },
      { jobId: 'j2', title: 'https://xhslink.com/b', url: 'https://xhslink.com/b', parser: 'dot', state: 'failed', error: '笔记已删除' },
      { jobId: 'j3', title: '能用的', url: 'u3', parser: 'dot', state: 'ready' },
    ],
  })
  render(<AgentPanel />)
  const [parsing, failed, ready] = screen.getAllByTestId('agent-context-card')
  expect(parsing).toHaveTextContent('解析中…')
  expect(failed).toHaveTextContent('笔记已删除')
  expect(await within(ready).findByText('能用的一条。')).toBeInTheDocument()
  expect(ready).not.toHaveTextContent('字')
  expect(detailCalls(fetchMock)).toEqual(['j3'])
})

it('没挑素材时,这一问自己找到的素材放在问题下面,带上回答里的编号;对话的素材不在这里重复', async () => {
  stubDetails([row('j9', { excerpt: '找到的这条。', chars: 120 })])
  show({
    turns: [turn({
      id: 't1',
      materials: [
        { n: 1, jobId: 'j9', title: '找到的笔记', url: 'u9', parser: 'model' },
        { n: 2, jobId: 'j1', title: '挑过的笔记', url: 'u1', parser: 'dot' },
      ],
    })],
    materials: [{ jobId: 'j1', title: '挑过的笔记', url: 'u1', parser: 'dot', state: 'ready' }],
  })
  render(<AgentPanel />)

  const found = screen.getByRole('region', { name: '用到的素材' })
  expect(within(screen.getByTestId('agent-turn')).getByRole('region', { name: '用到的素材' })).toBe(found)
  const cards = within(found).getAllByTestId('agent-context-card')
  expect(cards).toHaveLength(1)
  expect(within(cards[0]).getByLabelText('素材 1')).toHaveTextContent('1')
  expect(cards[0]).toHaveTextContent('找到的笔记')
  expect(await within(cards[0]).findByText('找到的这条。')).toBeInTheDocument()
  expect(within(screen.getByRole('region', { name: '素材' })).getAllByTestId('agent-context-card')).toHaveLength(1)
})

it('摘要没取到(本地服务没连上)时,下次再取;取到过的不再取', async () => {
  const fetchMock = vi.fn()
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockResolvedValue({ ok: true, status: 200, json: async () => [row('j1', { excerpt: '摘要', chars: 2 })] } as unknown as Response)
  vi.stubGlobal('fetch', fetchMock)
  const { loadMaterialDetails } = useAgent.getState()

  loadMaterialDetails(['j1'])
  loadMaterialDetails(['j1'])
  expect(fetchMock).toHaveBeenCalledTimes(1)
  // 第一次失败落定后才放行
  await vi.waitFor(() => {
    loadMaterialDetails(['j1'])
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
  await vi.waitFor(() => expect(useAgent.getState().materialDetails.j1).toEqual({ excerpt: '摘要', chars: 2 }))
  loadMaterialDetails(['j1'])
  expect(fetchMock).toHaveBeenCalledTimes(2)
})
