import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { VkChannel } from '../../host/vkClient'
import { useAppStore } from '../../store/appStore'
import { AgentPanel } from './AgentPanel'
import { apiVersionAtLeast, effortOptions, mainModels, textModels } from './AgentModelPicker'
import { resetAgentForTests, useAgent } from './agentStore'

const BASE = 'http://host.test'
const MODEL_KEY = 'zhuazhua:agent-model:v1'

const channel = (id: string, name: string, patch: Partial<VkChannel> = {}): VkChannel => ({
  id, name, base_url: `https://${id}.test/v1`, model_id: 'gpt-6.2-sol', key_env: `${id.toUpperCase()}_KEY`, api_style: 'openai_responses',
  key_stored: true, key_masked: 'sk-…', key_from_environment: false, reasoning_effort: 'medium', reasoning_effort_explicit: true,
  extra_headers: {}, enabled: true, ...patch,
})

const CHANNELS = [
  channel('geili', 'geili特惠'),
  channel('pro', 'geili · pro', { reasoning_effort: 'high' }),
  channel('kimi', 'Kimi', { model_id: 'kimi-k3' }),
  channel('off', '停用的', { enabled: false }),
]

const RELAY = {
  models: ['gpt-6-sol', 'gpt-6.2-sol', 'gpt-image-2', 'gpt-6.2-astra', 'gpt-5.6-luna', 'gpt-6.1-terra'],
  model_labels: { 'gpt-6.2-sol': 'GPT-6.2 Sol', 'gpt-6.2-astra': 'GPT-6.2 Astra', 'gpt-5.6-luna': 'GPT-5.6 Luna' },
}

/** 模型配置、接口版本、各渠道的 /models 和提问;提问只记下请求体。 */
function stubEngine({ apiVersion = '1.22.0', channels = CHANNELS, failing = [] as string[] } = {}) {
  const turns: Record<string, unknown>[] = []
  const listed: string[] = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname
    let body: unknown = {}
    if (path === '/vk/v1/providers') body = { channels, roles: { deep_analysis: 'geili', basic: 'geili' } }
    else if (path === '/vk/v1/health') body = { status: 'ok', apiVersion }
    else if (path === '/vk/v1/providers/test') {
      const { key_env: keyEnv } = JSON.parse(String(init?.body)) as { key_env: string }
      listed.push(keyEnv)
      body = failing.includes(keyEnv)
        ? { ok: false, reason_code: 'unauthorized', message: 'API key 无效或已过期' }
        : keyEnv === 'KIMI_KEY' ? { ok: true, reason_code: 'ok', message: '', models: ['kimi-k3', 'kimi-k2'] } : { ok: true, reason_code: 'ok', message: '', ...RELAY }
    } else if (path === '/vk/v1/agent/turns') {
      turns.push(JSON.parse(String(init?.body)))
      body = { turn_id: `turn-${turns.length}` }
    }
    return { ok: true, status: 200, json: async () => body } as unknown as Response
  })
  vi.stubGlobal('fetch', fetchMock)
  return { fetchMock, turns, listed }
}

const pill = () => screen.getByTestId('agent-model-picker')
const menu = () => screen.getByRole('menu', { name: '模型' })
const mainRows = () => within(menu()).getAllByRole('menuitemradio').map((row) => row.textContent)
const closed = () => waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())

async function openSub(name: RegExp) {
  await userEvent.click(pill())
  await userEvent.click(within(menu()).getByRole('menuitem', { name }))
}

async function ask(question: string) {
  fireEvent.change(screen.getByTestId('agent-chat-input'), { target: { value: question } })
  fireEvent.click(screen.getByTestId('agent-chat-send'))
}

beforeEach(() => {
  localStorage.clear()
  resetAgentForTests()
  useAgent.setState({ baseUrl: BASE })
  useAppStore.setState({ activeModule: 'agent' })
})
afterEach(() => {
  cleanup()
  resetAgentForTests()
  localStorage.clear()
  useAppStore.setState({ activeModule: 'commands' })
})

it('接口版本按数字比较', () => {
  expect(apiVersionAtLeast('1.22.0', [1, 22, 0])).toBe(true)
  expect(apiVersionAtLeast('1.110.0', [1, 22, 0])).toBe(true)
  expect(apiVersionAtLeast('2.0.0', [1, 22, 0])).toBe(true)
  expect(apiVersionAtLeast('1.21.9', [1, 22, 0])).toBe(false)
  expect(apiVersionAtLeast(null, [1, 22, 0])).toBe(false)
})

it('模型列表去掉画图模型，版本新的在前；推理强度没报时给默认几档，补上正在用的', () => {
  expect(textModels({ ok: true, reason_code: 'ok', message: '', ...RELAY }).map((model) => model.label))
    .toEqual(['GPT-6.2 Sol', 'GPT-6.2 Astra', 'gpt-6.1-terra', 'gpt-6-sol', 'GPT-5.6 Luna'])
  expect(effortOptions([], 'xhigh', 'medium')).toEqual(['low', 'medium', 'high', 'max', 'xhigh'])
  expect(effortOptions(['minimal', 'high'], 'high', null)).toEqual(['minimal', 'high'])
})

it('第一层最多 5 个，只留这个渠道上有的，正在用的一定在', () => {
  const effective = { channel: CHANNELS[0], modelId: 'm9', effort: 'medium' }
  const recent = ['m1', 'm2', 'gone', 'm3', 'm4', 'm5']
  const available = new Set(['gpt-6.2-sol', 'm1', 'm2', 'm3', 'm4', 'm5', 'm9'])
  expect(mainModels(effective, 'gpt-6.2-sol', recent, available)).toEqual(['gpt-6.2-sol', 'm1', 'm2', 'm3', 'm9'])
  // 列表还没取到时只有渠道配好的和正在用的
  expect(mainModels(effective, 'gpt-6.2-sol', recent, null)).toEqual(['gpt-6.2-sol', 'm9'])
})

it('默认跟着深度分析；从更多模型里选的留在第一层，提问带上渠道、模型和推理强度', async () => {
  const { turns, listed } = stubEngine()
  render(<AgentPanel />)
  await waitFor(() => expect(pill()).toHaveAccessibleName('模型：GPT-6.2 Sol，推理强度 medium'))
  expect(pill()).toHaveAttribute('title', 'geili特惠 · gpt-6.2-sol · 推理强度 medium')
  await waitFor(() => expect(listed).toEqual(['GEILI_KEY', 'PRO_KEY', 'KIMI_KEY']))

  await openSub(/更多模型/)
  const more = screen.getByRole('listbox', { name: '更多模型' })
  expect(within(more).getAllByRole('option').map((row) => row.textContent))
    .toEqual(['GPT-6.2 Sol', 'GPT-6.2 Astra', 'gpt-6.1-terra', 'gpt-6-sol', 'GPT-5.6 Luna'])
  await userEvent.click(within(more).getByRole('option', { name: 'GPT-6.2 Astra' }))
  await closed()
  expect(useAgent.getState().modelChoice).toEqual({ channelId: 'geili', modelId: 'gpt-6.2-astra', effort: 'medium' })
  expect(JSON.parse(localStorage.getItem(MODEL_KEY)!)).toMatchObject({ recent: ['gpt-6.2-astra'] })
  await waitFor(() => expect(pill()).toHaveAccessibleName('模型：GPT-6.2 Astra，推理强度 medium'))

  await userEvent.click(pill())
  expect(mainRows()).toEqual(['GPT-6.2 Sol深度分析1', 'GPT-6.2 Astra'])
  fireEvent.keyDown(menu(), { key: 'Escape' })
  await closed()

  await ask('这几条怎么看')
  await waitFor(() => expect(turns).toHaveLength(1))
  expect(turns[0]).toMatchObject({ question: '这几条怎么看', channel_id: 'geili', model_id: 'gpt-6.2-astra', reasoning_effort: 'medium' })
})

it('换推理强度；选回深度分析的模型和强度就恢复跟随，提问不带渠道和模型', async () => {
  const { turns } = stubEngine()
  render(<AgentPanel />)
  await waitFor(() => expect(pill()).toHaveAccessibleName(/GPT-6.2 Sol/))

  await openSub(/推理强度/)
  const efforts = screen.getByRole('listbox', { name: '推理强度' })
  expect(within(efforts).getAllByRole('option').map((row) => row.textContent)).toEqual(['low', 'medium', 'high', 'max'])
  expect(within(within(efforts).getByRole('option', { name: 'max' })).getByTitle('回答可能要等十几分钟')).toBeInTheDocument()
  await userEvent.click(within(efforts).getByRole('option', { name: 'max' }))
  await closed()
  expect(useAgent.getState().modelChoice).toEqual({ channelId: 'geili', modelId: 'gpt-6.2-sol', effort: 'max' })
  await waitFor(() => expect(pill()).toHaveAccessibleName('模型：GPT-6.2 Sol，推理强度 max'))
  expect(within(pill()).getByTitle('回答可能要等十几分钟')).toBeInTheDocument()

  await openSub(/推理强度/)
  await userEvent.click(screen.getByRole('option', { name: 'medium' }))
  await closed()
  expect(useAgent.getState().modelChoice).toBeNull()

  await ask('问')
  await waitFor(() => expect(turns).toHaveLength(1))
  expect(turns[0]).not.toHaveProperty('channel_id')
  expect(turns[0]).not.toHaveProperty('model_id')
})

it('换渠道时模型在那边也有就留着，没有就换成那个渠道配好的；推理强度不变', async () => {
  stubEngine()
  render(<AgentPanel />)
  await waitFor(() => expect(pill()).toHaveAccessibleName(/GPT-6.2 Sol/))

  await openSub(/渠道/)
  const channels = screen.getByRole('listbox', { name: '渠道' })
  expect(within(channels).getAllByRole('option').map((row) => row.textContent)).toEqual(['geili特惠深度分析', 'geili · pro', 'Kimi'])
  await userEvent.click(within(channels).getByRole('option', { name: 'geili · pro' }))
  await closed()
  expect(useAgent.getState().modelChoice).toEqual({ channelId: 'pro', modelId: 'gpt-6.2-sol', effort: 'medium' })

  await openSub(/渠道/)
  await userEvent.click(screen.getByRole('option', { name: 'Kimi' }))
  await closed()
  expect(useAgent.getState().modelChoice).toEqual({ channelId: 'kimi', modelId: 'kimi-k3', effort: 'medium' })
  await userEvent.click(pill())
  // 深度分析的模型 Kimi 上没有,第一层只剩 Kimi 配好的
  expect(mainRows()).toEqual(['kimi-k3'])
})

it('取不到模型列表时更多模型里说原因，第一层照样有配好的模型', async () => {
  stubEngine({ failing: ['GEILI_KEY'] })
  render(<AgentPanel />)
  // 没有列表就没有好读的名字,显示模型 id
  await waitFor(() => expect(pill()).toHaveAccessibleName('模型：gpt-6.2-sol，推理强度 medium'))

  await openSub(/更多模型/)
  await waitFor(() => expect(screen.getByText('模型列表没取到：API key 无效或已过期')).toBeInTheDocument())
  expect(within(screen.getByRole('listbox', { name: '更多模型' })).getAllByRole('option').map((row) => row.textContent)).toEqual(['gpt-6.2-sol'])
})

it('存的渠道停用或删掉了，回到跟随深度分析', async () => {
  useAgent.getState().setModelChoice({ channelId: 'off', modelId: 'gpt-6.2-sol', effort: 'high' }, ['gpt-6.2-astra'])
  stubEngine()
  render(<AgentPanel />)
  await waitFor(() => expect(useAgent.getState().modelChoice).toBeNull())
  expect(JSON.parse(localStorage.getItem(MODEL_KEY)!)).toEqual({ choice: null, recent: ['gpt-6.2-astra'] })
  expect(pill()).toHaveAccessibleName('模型：GPT-6.2 Sol，推理强度 medium')
})

it('引擎接口版本低于 1.22.0 时不显示', async () => {
  const { fetchMock } = stubEngine({ apiVersion: '1.21.0' })
  render(<AgentPanel />)
  await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/vk/v1/health'))).toBe(true))
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(screen.queryByTestId('agent-model-picker')).not.toBeInTheDocument()
})

it('不在爪爪页时不去读模型配置', () => {
  useAppStore.setState({ activeModule: 'vk' })
  const { fetchMock } = stubEngine()
  render(<AgentPanel />)
  expect(fetchMock).not.toHaveBeenCalled()
})
