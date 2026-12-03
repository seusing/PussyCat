// 爪爪对话记录:存在宿主上的文件里(server/agent-history-store.mjs),整份读写。
// 这里是存档格式、读回时的整理,以及跟宿主说话的客户端;什么时候存由 agentStore 决定。
import { HostRequestError } from '../../host/errors'
import type { VkAgentParser } from '../../host/vkClient'

export type AgentMaterialState = 'ready' | 'parsing' | 'failed'

/** 对话的一条素材:视频解析里的一条任务(贴进来的小红书链接先是「解析中」)。 */
export type AgentMaterial = {
  jobId: string
  title: string
  url: string
  parser: VkAgentParser
  /** 同一次提交的任务共用;素材标签按它查任务编号 */
  batchId?: string
  state: AgentMaterialState
  /** 解析失败的原因,悬停看 */
  error?: string
}

/** 这一问实际用上的素材;回答里的 [n] 对应这里的 n。 */
export type AgentTurnMaterial = {
  n: number
  jobId: string
  title: string
  url: string
  parser: VkAgentParser
}

/** parsing:等贴进来的小红书链接解析完;running:引擎在回答。 */
export type AgentTurnState = 'parsing' | 'running' | 'done' | 'stopped' | 'error'

export type AgentTurn = {
  id: string
  question: string
  answer: string
  state: AgentTurnState
  /** 引擎报的当前步骤 */
  step: string
  materials: AgentTurnMaterial[]
  /** 给了但没用上的素材(没有笔记等) */
  skipped: { jobId: string; title: string; reason: string }[]
  /** 这一问里没提交的其他平台链接 */
  otherLinks: string[]
  costCny: number | null
  error: string
  /** 提问的时刻 */
  startedAt: number
  /** 回答结束(答完、停止、出错)的时刻 */
  finishedAt?: number
}

export type AgentConversation = {
  id: string
  /** 第一问或改过的名字;空时按素材显示(见 agentConversationTitle) */
  title: string
  createdAt: number
  /** 最近一次提问的时刻,列表按它排 */
  updatedAt: number
  materials: AgentMaterial[]
  turns: AgentTurn[]
}

export type AgentHistoryFile = {
  version: 1
  conversations: AgentConversation[]
}

const TURN_STATES: readonly string[] = ['parsing', 'running', 'done', 'stopped', 'error']
const MATERIAL_STATES: readonly string[] = ['ready', 'parsing', 'failed']
const TITLE_MAX = 80

export const conversationTitle = (question: string) => question.replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX)

/** 列表里显示的名字:起过名字用名字,否则用第一条素材(「… 等 3 条」),都没有用第一问。 */
export function agentConversationTitle(conversation: Pick<AgentConversation, 'title' | 'materials' | 'turns'>): string {
  if (conversation.title) return conversation.title
  const [first] = conversation.materials
  if (first) {
    const rest = conversation.materials.length - 1
    return conversationTitle(rest > 0 ? `${first.title} 等 ${conversation.materials.length} 条` : first.title)
  }
  return conversationTitle(conversation.turns[0]?.question ?? '') || '新对话'
}

export function serializeAgentHistory(conversations: AgentConversation[]): AgentHistoryFile {
  return { version: 1, conversations }
}

const linkText = (text: string) => text.replace(/[[\]]/g, (char) => `\\${char}`)

/** 一个对话整理成 Markdown(存入灵感库用):每问一节,下面是回答和这一问用上的素材,编号与回答里的 [n] 对应。 */
export function agentConversationMarkdown(conversation: AgentConversation): string {
  return conversation.turns.map((turn) => {
    const parts = [`## ${conversationTitle(turn.question)}`]
    const answer = turn.answer.trim()
    if (answer) parts.push(answer)
    if (turn.materials.length > 0) {
      parts.push(['素材：', ...turn.materials.map((item) => `${item.n}. [${linkText(item.title || item.url)}](${item.url})`)].join('\n'))
    }
    return parts.join('\n\n')
  }).join('\n\n')
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const str = (value: unknown) => (typeof value === 'string' ? value : '')
const time = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined)
const parser = (value: unknown): VkAgentParser => (value === 'dot' ? 'dot' : 'model')
const records = (value: unknown) => (Array.isArray(value) ? value.filter(isRecord) : [])

function readMaterial(raw: Record<string, unknown>): AgentMaterial | null {
  if (!str(raw.jobId)) return null
  const state = (MATERIAL_STATES.includes(str(raw.state)) ? raw.state : 'ready') as AgentMaterialState
  return {
    jobId: str(raw.jobId),
    title: str(raw.title) || str(raw.url) || str(raw.jobId),
    url: str(raw.url),
    parser: parser(raw.parser),
    ...(str(raw.batchId) ? { batchId: str(raw.batchId) } : {}),
    state,
    ...(state === 'failed' ? { error: str(raw.error) || '解析没有完成' } : {}),
  }
}

function readTurn(raw: Record<string, unknown>): AgentTurn | null {
  if (!str(raw.id) || !str(raw.question)) return null
  let state = (TURN_STATES.includes(str(raw.state)) ? raw.state : 'done') as AgentTurnState
  // 应用关掉时还在等解析或在答的一问:定格成「已停止」
  if (state === 'parsing' || state === 'running') state = 'stopped'
  const finishedAt = time(raw.finishedAt)
  return {
    id: str(raw.id),
    question: str(raw.question),
    answer: str(raw.answer),
    state,
    step: '',
    materials: records(raw.materials).flatMap((item) => {
      const n = item.n
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || !str(item.jobId)) return []
      return [{ n, jobId: str(item.jobId), title: str(item.title), url: str(item.url), parser: parser(item.parser) }]
    }),
    skipped: records(raw.skipped).flatMap((item) => (str(item.jobId)
      ? [{ jobId: str(item.jobId), title: str(item.title), reason: str(item.reason) }]
      : [])),
    otherLinks: Array.isArray(raw.otherLinks) ? raw.otherLinks.filter((item): item is string => typeof item === 'string' && !!item) : [],
    costCny: typeof raw.costCny === 'number' && Number.isFinite(raw.costCny) ? raw.costCny : null,
    error: state === 'error' ? str(raw.error) || '爪爪这次没有答出来' : '',
    startedAt: time(raw.startedAt) ?? 0,
    ...(finishedAt !== undefined ? { finishedAt } : {}),
  }
}

/** 读回存档:认不出的条目丢掉,既没有素材也没有一问的对话也丢掉;不抛错。 */
export function readAgentHistory(raw: unknown): AgentConversation[] {
  if (!isRecord(raw) || !Array.isArray(raw.conversations)) return []
  const seen = new Set<string>()
  const conversations: AgentConversation[] = []
  for (const item of raw.conversations) {
    if (!isRecord(item) || !str(item.id) || seen.has(str(item.id))) continue
    const turns = records(item.turns).map(readTurn).filter((turn): turn is AgentTurn => !!turn)
    const materials: AgentMaterial[] = []
    for (const material of records(item.materials).map(readMaterial)) {
      if (material && !materials.some((known) => known.jobId === material.jobId)) materials.push(material)
    }
    if (turns.length === 0 && materials.length === 0) continue
    seen.add(str(item.id))
    const createdAt = time(item.createdAt) ?? turns[0]?.startedAt ?? 0
    conversations.push({
      id: str(item.id),
      title: conversationTitle(str(item.title)),
      createdAt,
      updatedAt: time(item.updatedAt) ?? createdAt,
      materials,
      turns,
    })
  }
  return conversations
}

export type AgentHistoryPersistence = {
  load: () => Promise<{ exists: boolean; history: unknown }>
  save: (history: AgentHistoryFile) => Promise<void>
}

async function call(url: string, init?: RequestInit): Promise<{ exists?: unknown; history?: unknown }> {
  let response: Response
  try {
    response = await fetch(url, { cache: 'no-store', ...init })
  } catch {
    throw new HostRequestError('无法连接爪爪本地服务，请稍后重试')
  }
  const body = await response.json().catch(() => null) as { error?: unknown; reasonCode?: unknown; exists?: unknown; history?: unknown } | null
  if (!response.ok) {
    throw new HostRequestError(
      typeof body?.error === 'string' ? body.error : `HTTP ${response.status}`,
      undefined,
      response.status,
      typeof body?.reasonCode === 'string' ? body.reasonCode : undefined,
    )
  }
  return body ?? {}
}

export function createHostAgentHistoryPersistence(baseUrl: string): AgentHistoryPersistence {
  const url = `${baseUrl.replace(/\/$/, '')}/agent/history`
  return {
    async load() {
      const body = await call(url)
      return { exists: body.exists === true, history: body.history }
    },
    async save(history) {
      await call(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(history),
      })
    },
  }
}
