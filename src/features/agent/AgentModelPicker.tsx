import { useCallback, useEffect, useRef, useState } from 'react'
import { ModelPicker, type MenuOption, type Submenu } from '../../components/ModelPicker'
import {
  fetchVkHealth, fetchVkProviderSettings, testVkProvider,
  type VkChannel, type VkProviderSettings, type VkProviderTestResult,
} from '../../host/vkClient'
import { useAppStore } from '../../store/appStore'
import { vkErrorText } from '../vk/vkErrors'
import { useAgent, type AgentModelChoice } from './agentStore'

/** 引擎从这个接口版本起认提问里的 model_id 和 reasoning_effort */
const MODEL_API_VERSION = [1, 22, 0] as const
const DEEP_ROLE = 'deep_analysis'
/** 菜单第一层最多列几个模型 */
export const MAIN_MODELS = 5
/** 中转站没说支持哪些推理强度时给这几档 */
const EFFORTS = ['low', 'medium', 'high', 'max']
/** 这几档在中转站上可能要等很久,标 ⚠ */
const SLOW_EFFORTS = new Set(['xhigh', 'max'])
const SLOW_WARNING = '回答可能要等十几分钟'
/** 画图、向量、语音这类回答不了文字问题的模型,按名字认出来不列 */
const NON_TEXT_MODEL = /(^|[-_./])(image|dall-e|embedding|tts|whisper|moderation)/i

export type ModelInfo = { id: string; label: string; efforts: string[] }

/** 一个渠道上的模型列表(模型配置「获取模型列表」那一步);models 为 null 是没取到 */
type ChannelModels = { signature: string; models: ModelInfo[] | null; error: string }

/** 现在实际用的渠道、模型和推理强度 */
type Effective = { channel: VkChannel; modelId: string; effort: string | null }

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

/** 能用的渠道:启用、有 key、填了地址和模型。 */
export function usableChannels(settings: VkProviderSettings): VkChannel[] {
  return settings.channels.filter((channel) => channel.enabled && channel.key_stored && channel.base_url.trim() && channel.model_id.trim())
}

// 地址、key、接口风格变了,模型列表要重取
const signatureOf = (channel: VkChannel) => [channel.base_url, channel.key_env, channel.api_style].join('\n')
const channelName = (channel: VkChannel) => channel.name.trim() || channel.model_id
const byVersion = (a: ModelInfo, b: ModelInfo) => b.id.localeCompare(a.id, undefined, { numeric: true })

/** /models 的结果 → 能回答文字问题的模型,版本新的在前。 */
export function textModels(result: VkProviderTestResult): ModelInfo[] {
  return (result.models ?? [])
    .filter((id) => !NON_TEXT_MODEL.test(id))
    .map((id) => ({ id, label: result.model_labels?.[id] ?? id, efforts: result.reasoning_efforts?.[id] ?? [] }))
    .sort(byVersion)
}

/** 和深度分析现在用的一模一样时存 null,之后跟着深度分析走。 */
export function normalizeChoice(next: AgentModelChoice, deep: VkChannel | undefined): AgentModelChoice | null {
  const same = deep && next.channelId === deep.id && next.modelId === deep.model_id
    && next.effort === (deep.reasoning_effort || null)
  return same ? null : next
}

/**
 * 第一层:深度分析的模型、这个渠道配好的模型、最近选过的,只留这个渠道上有的,最多 MAIN_MODELS 个;
 * 正在用的一定在。available 为 null 是这个渠道的列表还没取到。
 */
export function mainModels(effective: Effective, deepModel: string | null, recent: readonly string[], available: ReadonlySet<string> | null): string[] {
  const has = (id: string) => (available ? available.has(id) : id === effective.channel.model_id || id === effective.modelId)
  const ids = [...new Set([deepModel, effective.channel.model_id, ...recent])]
    .filter((id): id is string => !!id && has(id))
    .slice(0, MAIN_MODELS)
  return ids.includes(effective.modelId) ? ids : [...ids.slice(0, MAIN_MODELS - 1), effective.modelId]
}

/** 推理强度的几档:中转站报了就用它的,没报用默认几档;正在用的和渠道配的不在里面时补上。 */
export function effortOptions(reported: readonly string[], ...extra: (string | null)[]): string[] {
  return [...new Set([...(reported.length ? reported : EFFORTS), ...extra.filter((effort): effort is string => !!effort)])]
}

/**
 * 爪爪的模型菜单,只管之后的提问。第一层是模型,下面是推理强度、渠道和更多模型;
 * 和深度分析用的一模一样时就是跟着深度分析走。存的渠道停用或删掉了也回到跟随。
 * 引擎还不认 model_id 时不出现。
 */
export function AgentModelPicker() {
  const baseUrl = useAgent((state) => state.baseUrl)
  const choice = useAgent((state) => state.modelChoice)
  const recent = useAgent((state) => state.recentModels)
  const setModelChoice = useAgent((state) => state.setModelChoice)
  const shown = useAppStore((state) => state.activeModule === 'agent')
  const [settings, setSettings] = useState<VkProviderSettings | null>(null)
  const [lists, setLists] = useState<Record<string, ChannelModels>>({})
  const listsRef = useRef(lists)
  listsRef.current = lists
  const latest = useRef(0)

  // 每个渠道各取一次 /models(不花 token);again 时连取过的也重取
  const loadModels = useCallback((channels: VkChannel[], again: boolean) => {
    for (const channel of channels) {
      const signature = signatureOf(channel)
      const known = listsRef.current[channel.id]
      if (!again && known?.signature === signature && known.models) continue
      void testVkProvider({ base_url: channel.base_url, key_env: channel.key_env, api_style: channel.api_style }, baseUrl)
        .then((result): ChannelModels => (result.ok
          ? { signature, models: textModels(result), error: '' }
          : { signature, models: null, error: result.message }))
        .catch((error: unknown): ChannelModels => ({ signature, models: null, error: vkErrorText(error, '连不上引擎') }))
        // 重取失败时留着上一次取到的
        .then((entry) => setLists((current) => {
          const previous = current[channel.id]
          const keep = !entry.models && previous?.signature === signature && previous.models
          return keep ? current : { ...current, [channel.id]: entry }
        }))
    }
  }, [baseUrl])

  const refresh = useCallback((again: boolean) => {
    const request = ++latest.current
    void (async () => {
      try {
        const next = await fetchVkProviderSettings(baseUrl)
        // 健康检查不会拉起引擎,读过模型配置(这一步会拉起)再看接口版本
        const health = await fetchVkHealth(baseUrl)
        if (request !== latest.current) return
        if (!apiVersionAtLeast(health.apiVersion, MODEL_API_VERSION)) {
          setSettings(null)
          return
        }
        setSettings(next)
        loadModels(usableChannels(next), again)
        const stored = useAgent.getState()
        if (stored.modelChoice && !usableChannels(next).some((channel) => channel.id === stored.modelChoice?.channelId)) {
          setModelChoice(null, stored.recentModels)
        }
      } catch {
        // 读不到时留着上一次的;引擎没起来,爪爪这时也问不了
      }
    })()
  }, [baseUrl, loadModels, setModelChoice])

  // 切到爪爪页时连模型列表一起取;每次展开再读一次模型配置,在模型配置里改过的马上看得到
  useEffect(() => {
    if (shown) refresh(true)
  }, [shown, refresh])

  if (!settings) return null
  const channels = usableChannels(settings)
  const deep = channels.find((channel) => channel.id === settings.roles[DEEP_ROLE])
  const chosen = choice ? channels.find((channel) => channel.id === choice.channelId) : undefined
  const effective: Effective | null = choice && chosen
    ? { channel: chosen, modelId: choice.modelId, effort: choice.effort }
    : deep ? { channel: deep, modelId: deep.model_id, effort: deep.reasoning_effort || null } : null
  if (!effective) return null

  const entry = lists[effective.channel.id]
  const known = entry?.models ?? null
  const all = [...(known ?? [])]
  for (const id of [effective.channel.model_id, effective.modelId]) {
    if (!all.some((model) => model.id === id)) all.push({ id, label: id, efforts: [] })
  }
  all.sort(byVersion)
  const info = (id: string) => all.find((model) => model.id === id) ?? { id, label: id, efforts: [] }
  const main = mainModels(effective, deep?.model_id ?? null, recent, known && new Set(all.map((model) => model.id)))
  const onDeep = !!deep && effective.channel.id === deep.id

  const commit = (next: AgentModelChoice, added?: string) => {
    const recentNext = added && !main.includes(added) ? [added, ...recent.filter((id) => id !== added)].slice(0, MAIN_MODELS) : recent
    setModelChoice(normalizeChoice(next, deep), recentNext)
  }
  const pickModel = (modelId: string) => commit({ channelId: effective.channel.id, modelId, effort: effective.effort }, modelId)

  const slow = (effort: string | null) => (effort && SLOW_EFFORTS.has(effort) ? SLOW_WARNING : undefined)
  const effortSub: Submenu = {
    key: 'effort',
    label: '推理强度',
    value: effective.effort ?? '默认',
    warning: slow(effective.effort),
    options: effortOptions(info(effective.modelId).efforts, effective.effort, effective.channel.reasoning_effort || null)
      .map((effort) => ({ id: effort, label: effort, warning: slow(effort) })),
    selected: effective.effort,
    onSelect: (effort) => commit({ channelId: effective.channel.id, modelId: effective.modelId, effort }),
  }
  const channelSub: Submenu = {
    key: 'channel',
    label: '渠道',
    value: channelName(effective.channel),
    options: channels.map((channel) => ({
      id: channel.id,
      label: channelName(channel),
      ...(channel.id === deep?.id ? { tag: '深度分析' } : {}),
    })),
    selected: effective.channel.id,
    onSelect: (channelId) => {
      const target = channels.find((channel) => channel.id === channelId)
      if (!target) return
      // 模型在那个渠道上也有就留着,否则换成那个渠道配好的
      const list = lists[channelId]?.models
      const keep = list ? list.some((model) => model.id === effective.modelId) : effective.modelId === target.model_id
      commit({ channelId, modelId: keep ? effective.modelId : target.model_id, effort: effective.effort })
    },
  }
  const moreSub: Submenu = {
    key: 'more',
    label: '更多模型',
    options: all.map((model) => ({ id: model.id, label: model.label, title: model.id })),
    selected: effective.modelId,
    onSelect: pickModel,
    searchable: true,
    note: entry ? (entry.models ? undefined : `模型列表没取到：${entry.error}`) : '正在取模型列表…',
  }

  const current = info(effective.modelId)
  return (
    <ModelPicker
      models={main.map((id): MenuOption => ({
        id,
        label: info(id).label,
        title: id,
        ...(onDeep && id === deep?.model_id ? { tag: '深度分析' } : {}),
      }))}
      value={effective.modelId}
      onChange={pickModel}
      sections={[channels.length > 1 ? [effortSub, channelSub] : [effortSub], [moreSub]]}
      name={current.label}
      detail={effective.effort ?? undefined}
      warning={slow(effective.effort)}
      title={[channelName(effective.channel), effective.modelId, effective.effort && `推理强度 ${effective.effort}`].filter(Boolean).join(' · ')}
      label="模型"
      ariaLabel={`模型：${current.label}${effective.effort ? `，推理强度 ${effective.effort}` : ''}`}
      onOpen={() => refresh(false)}
      data-testid="agent-model-picker"
    />
  )
}
