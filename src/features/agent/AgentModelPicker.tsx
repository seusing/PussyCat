import { useCallback, useEffect, useRef, useState } from 'react'
import { ModelPicker, type PickerModel } from '../../components/ModelPicker'
import { fetchVkHealth, fetchVkProviderSettings, type VkProviderSettings } from '../../host/vkClient'
import { useAppStore } from '../../store/appStore'
import { useAgent } from './agentStore'

/** 引擎从这个接口版本起认提问里的 channel_id */
const CHANNEL_API_VERSION = [1, 21, 0] as const
const DEEP_ROLE = 'deep_analysis'

/** version(形如 1.21.0)不低于 required;读不出来算低。 */
export function apiVersionAtLeast(version: string | null, required: readonly number[]): boolean {
  if (!version) return false
  const parts = version.split('.').map((part) => Number.parseInt(part, 10) || 0)
  for (let i = 0; i < required.length; i += 1) {
    const part = parts[i] ?? 0
    if (part !== required[i]) return part > required[i]
  }
  return true
}

type Choices = { models: PickerModel[]; deepId: string | null }

/** 能用的通道(启用、有 key、填了地址和模型);深度分析用的那个标出来。 */
export function agentModelChoices(settings: VkProviderSettings): Choices {
  const deepId = settings.roles[DEEP_ROLE] ?? null
  const models = settings.channels
    .filter((channel) => channel.enabled && channel.key_stored && channel.base_url.trim() && channel.model_id.trim())
    .map((channel) => {
      const name = channel.name.trim() || channel.model_id
      return {
        id: channel.id,
        name,
        icon: <span className="agent-model-mark">{[...name][0]?.toUpperCase()}</span>,
        ...(channel.id === deepId ? { tag: '深度分析' } : {}),
        description: channel.reasoning_effort ? `${channel.model_id} · 推理强度 ${channel.reasoning_effort}` : channel.model_id,
      }
    })
  return { models, deepId }
}

/**
 * 爪爪的模型选择器,只管之后的提问。选深度分析那一行就是跟着深度分析走;
 * 存的通道停用或删掉了也回到跟随。引擎还不认 channel_id 时不出现。
 */
export function AgentModelPicker() {
  const baseUrl = useAgent((state) => state.baseUrl)
  const channelId = useAgent((state) => state.channelId)
  const setChannel = useAgent((state) => state.setChannel)
  const shown = useAppStore((state) => state.activeModule === 'agent')
  const [choices, setChoices] = useState<Choices | null>(null)
  const latest = useRef(0)

  const refresh = useCallback(() => {
    const request = ++latest.current
    void (async () => {
      try {
        const settings = await fetchVkProviderSettings(baseUrl)
        // 健康检查不会拉起引擎,读过模型配置(这一步会拉起)再看接口版本
        const health = await fetchVkHealth(baseUrl)
        if (request !== latest.current) return
        if (!apiVersionAtLeast(health.apiVersion, CHANNEL_API_VERSION)) {
          setChoices(null)
          return
        }
        const next = agentModelChoices(settings)
        setChoices(next)
        const stored = useAgent.getState().channelId
        if (stored && (stored === next.deepId || !next.models.some((model) => model.id === stored))) setChannel(null)
      } catch {
        // 读不到时留着上一次的列表;引擎没起来,爪爪这时也问不了
      }
    })()
  }, [baseUrl, setChannel])

  // 每次切到爪爪页取一次,每次展开再取一次:在模型配置里改过的马上看得到
  useEffect(() => {
    if (shown) refresh()
  }, [shown, refresh])

  if (!choices || choices.models.length === 0) return null
  return (
    <ModelPicker
      models={choices.models}
      value={channelId ?? choices.deepId}
      onChange={(id) => setChannel(id === choices.deepId ? null : id)}
      onOpen={refresh}
      label="模型"
      placeholder="选模型"
      data-testid="agent-model-picker"
    />
  )
}
