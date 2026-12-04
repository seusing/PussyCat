import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { VkChannel } from '../../host/vkClient'
import { useAppStore } from '../../store/appStore'
import { AgentPanel } from './AgentPanel'
import { apiVersionAtLeast } from './AgentModelPicker'
import { resetAgentForTests, useAgent } from './agentStore'

const BASE = 'http://host.test'
const CHANNEL_KEY = 'zhuazhua:agent-channel:v1'

const channel = (id: string, name: string, patch: Partial<VkChannel> = {}): VkChannel => ({
  id, name, base_url: 'https://api.test/v1', model_id: `${id}-model`, key_env: `${id.toUpperCase()}_KEY`, api_style: 'openai',
  key_stored: true, key_masked: 'sk-…', key_from_environment: false, reasoning_effort: 'medium', reasoning_effort_explicit: true,
  extra_headers: {}, enabled: true, ...patch,
})

const CHANNELS = [
  channel('deep', 'DeepSeek'),
  channel('kimi', 'Kimi', { reasoning_effort: '' }),
  channel('off', '停用的', { enabled: false }),
  channel('nokey', '没 key 的', { key_stored: false }),
]

/** 模型配置、接口版本和提问三个接口;提问只记下请求体。 */
function stubEngine({ apiVersion = '1.21.0', channels = CHANNELS } = {}) {
  const turns: unknown[] = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname
    let body: unknown = {}
    if (path === '/vk/v1/providers') body = { channels, roles: { deep_analysis: 'deep', basic_processing: 'kimi' } }
    else if (path === '/vk/v1/health') body = { status: 'ok', apiVersion }
    else if (path === '/vk/v1/agent/turns') {
      turns.push(JSON.parse(String(init?.body)))
      body = { turn_id: `turn-${turns.length}` }
    }
    return { ok: true, status: 200, json: async () => body } as unknown as Response
  })
  vi.stubGlobal('fetch', fetchMock)
  return { fetchMock, turns }
}

const pill = () => screen.getByTestId('agent-model-picker')

beforeEach(() => {
  resetAgentForTests()
  useAgent.setState({ baseUrl: BASE })
  useAppStore.setState({ activeModule: 'agent' })
})
afterEach(() => {
  cleanup()
  resetAgentForTests()
  useAppStore.setState({ activeModule: 'commands' })
})

it('接口版本按数字比较', () => {
  expect(apiVersionAtLeast('1.21.0', [1, 21, 0])).toBe(true)
  expect(apiVersionAtLeast('1.110.0', [1, 21, 0])).toBe(true)
  expect(apiVersionAtLeast('2.0.0', [1, 21, 0])).toBe(true)
  expect(apiVersionAtLeast('1.20.9', [1, 21, 0])).toBe(false)
  expect(apiVersionAtLeast(null, [1, 21, 0])).toBe(false)
})

it('只列能用的通道，深度分析那个带标签；默认跟着它，选别的会存住并带进提问', async () => {
  const { turns } = stubEngine()
  render(<AgentPanel />)
  await waitFor(() => expect(pill()).toHaveAccessibleName('模型：DeepSeek'))

  await userEvent.click(pill())
  expect(screen.getAllByRole('option').map((row) => row.textContent)).toEqual(['DDeepSeek深度分析', 'KKimi'])
  expect(screen.getByText('deep-model · 推理强度 medium')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('option', { name: /Kimi/ }))
  expect(useAgent.getState().channelId).toBe('kimi')
  expect(localStorage.getItem(CHANNEL_KEY)).toBe('kimi')
  await waitFor(() => expect(pill()).toHaveAccessibleName('模型：Kimi'))

  fireEvent.change(screen.getByTestId('agent-chat-input'), { target: { value: '这几条怎么看' } })
  fireEvent.click(screen.getByTestId('agent-chat-send'))
  await waitFor(() => expect(turns).toHaveLength(1))
  expect(turns[0]).toMatchObject({ question: '这几条怎么看', channel_id: 'kimi' })
})

it('选回深度分析那一行就恢复跟随，提问不带 channel_id', async () => {
  localStorage.setItem(CHANNEL_KEY, 'kimi')
  useAgent.setState({ channelId: 'kimi' })
  const { turns } = stubEngine()
  render(<AgentPanel />)
  await waitFor(() => expect(pill()).toHaveAccessibleName('模型：Kimi'))

  await userEvent.click(pill())
  await userEvent.click(screen.getByRole('option', { name: /DeepSeek/ }))
  expect(useAgent.getState().channelId).toBeNull()
  expect(localStorage.getItem(CHANNEL_KEY)).toBeNull()

  fireEvent.change(screen.getByTestId('agent-chat-input'), { target: { value: '问' } })
  fireEvent.click(screen.getByTestId('agent-chat-send'))
  await waitFor(() => expect(turns).toHaveLength(1))
  expect(turns[0]).not.toHaveProperty('channel_id')
})

it('存的通道停用或删掉了，回到跟随深度分析', async () => {
  localStorage.setItem(CHANNEL_KEY, 'off')
  useAgent.setState({ channelId: 'off' })
  stubEngine()
  render(<AgentPanel />)
  await waitFor(() => expect(useAgent.getState().channelId).toBeNull())
  expect(localStorage.getItem(CHANNEL_KEY)).toBeNull()
  expect(pill()).toHaveAccessibleName('模型：DeepSeek')
})

it('引擎接口版本低于 1.21.0 时不显示', async () => {
  const { fetchMock } = stubEngine({ apiVersion: '1.20.0' })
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
