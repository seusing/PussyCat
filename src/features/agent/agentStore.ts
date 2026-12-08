import { create } from 'zustand'
import { HostRequestError } from '../../host/errors'
import {
  XHS_DOT_PROFILE, fetchVkAgentMaterials, fetchVkAgentMaterialsByJob, fetchVkAgentTurn, fetchVkJob, postVkAgentTurn,
  postVkAgentTurnCancel, postVkJob,
  type VkAgentMaterial, type VkAgentTurn,
} from '../../host/vkClient'
import { useAppStore } from '../../store/appStore'
import { isXiaohongshuSource } from '../vk/VideoSourceCoverFlow'
import { batchState } from '../vk/batchMembers'
import { LINK_PATTERN, extractSources } from '../vk/sourceInput'
import { vkErrorText } from '../vk/vkErrors'
import {
  conversationTitle, readAgentHistory, serializeAgentHistory,
  type AgentConversation, type AgentHistoryPersistence, type AgentMaterial, type AgentTurn, type AgentTurnState,
} from './agentHistory'

export type { AgentConversation, AgentMaterial, AgentTurn, AgentTurnMaterial } from './agentHistory'

/** 有素材时输入框上方的动作:每个按钮就是发一句预设问题。 */
export const AGENT_ACTIONS = [
  { key: 'refine', label: '提炼', question: '提炼这些笔记：一句话结论、能照着做的步骤、值得怀疑的说法。', minMaterials: 1 },
  { key: 'synthesize', label: '合成一篇', question: '把这些笔记合成一篇：去掉重复，按主题组织，保留每条独有的内容。', minMaterials: 2 },
  { key: 'compare', label: '对比观点', question: '对比这些笔记的观点：哪里一致、哪里冲突、各自凭什么这么说。', minMaterials: 2 },
] as const
export const REFINE_QUESTION = AGENT_ACTIONS[0].question
/** 引擎一问最多接这么多条素材 */
export const MAX_AGENT_MATERIALS = 12

export type AgentMaterialInput = Omit<AgentMaterial, 'state' | 'error'>

/** 对话记录的存取状态:没接宿主(演示模式、测试)时只在内存里。 */
export type AgentHistoryPhase = 'memory' | 'loading' | 'ready' | 'error'

/** 爪爪选的渠道、模型和推理强度;effort 为 null 时用渠道自己配的。 */
export type AgentModelChoice = { channelId: string; modelId: string; effort: string | null }

/** 素材卡片上的笔记开头和正文字数;chars 为 null 是引擎没给(1.23.0 以前)。 */
export type AgentMaterialDetail = { excerpt: string; chars: number | null }

/** 正在等解析或在答的那一问;同一时间只有一问。remoteId 是引擎的 turn_id,发出去之前为 null。 */
type Live = { conversationId: string; turnId: string; remoteId: string | null }

type AgentState = {
  /** 全部对话,存档顺序;列表按 updatedAt 排 */
  conversations: AgentConversation[]
  /** 正在看的对话;null 是还没有素材、也没问过的新对话 */
  activeId: string | null
  live: Live | null
  /** 本地服务地址;没接宿主时用 vkClient 的默认值 */
  baseUrl: string | undefined
  /** 爪爪选的渠道、模型和推理强度,只管之后的提问;null 是跟着深度分析走 */
  modelChoice: AgentModelChoice | null
  /** 在爪爪里选过的模型,最近的在前;模型菜单的第一层据此列出 */
  recentModels: string[]
  setModelChoice: (choice: AgentModelChoice | null, recentModels: string[]) => void
  /** 最近完成的解析结果(「添加素材」不带关键词时列的);取到过就留着,再打开选择框时先摆上 */
  recentMaterials: VkAgentMaterial[] | null
  /** 重取最近完成的解析结果;正在取时返回同一个请求 */
  loadRecentMaterials: () => Promise<VkAgentMaterial[]>
  /** 素材卡片用的摘要和字数,按 jobId;取到过就留着 */
  materialDetails: Record<string, AgentMaterialDetail>
  /** 记下列表里带来的摘要和字数 */
  rememberMaterialDetails: (items: VkAgentMaterial[]) => void
  /** 取这些任务的摘要和字数;已有的、正在取的、取过但引擎没给的不再取 */
  loadMaterialDetails: (jobIds: string[]) => void
  history: { phase: AgentHistoryPhase; error: string }
  ask: (text: string) => void
  stop: () => void
  regenerate: () => void
  newConversation: () => void
  openConversation: (id: string) => void
  /** 改对话的名字;空白不改。不动排序 */
  renameConversation: (id: string, title: string) => void
  /** 删掉一个对话;正在答的那个不删 */
  deleteConversation: (id: string) => void
  retryHistory: () => void
  /** 加进正在看的对话;还没有对话就新建一个 */
  addMaterials: (materials: AgentMaterialInput[]) => void
  removeMaterial: (jobId: string) => void
  /** 交给爪爪:新建一段带着这些素材的对话,切到爪爪页,直接发「提炼」 */
  handOver: (materials: AgentMaterialInput[]) => void
}

const TURN_POLL_MS = 400
const JOB_POLL_MS = 2000
// 连续这么多次取不到回答才算失败;一次请求没回来不该让整段回答作废
const POLL_FAILURE_LIMIT = 5
const HISTORY_TURNS = 6
// 历史回答每条截到 1,500 字:6 轮加起来也远低于宿主 64KB 的请求体上限
const HISTORY_ANSWER_MAX = 1500
const PARSING_STEP = '正在解析小红书链接'
// 存档:改动停下来 800ms 后整份写一次;一直在变(回答流式到达)时最多攒 4 秒
const SAVE_DEBOUNCE_MS = 800
const SAVE_MAX_WAIT_MS = 4000
const SAVE_RETRY_MS = 10_000
const MODEL_KEY = 'zhuazhua:agent-model:v1'

type StoredModel = { choice: AgentModelChoice | null; recent: string[] }

function loadModel(): StoredModel {
  try {
    const raw = JSON.parse(localStorage.getItem(MODEL_KEY) ?? 'null') as Partial<StoredModel> | null
    const choice = raw?.choice
    return {
      choice: choice && typeof choice.channelId === 'string' && typeof choice.modelId === 'string'
        ? { channelId: choice.channelId, modelId: choice.modelId, effort: typeof choice.effort === 'string' ? choice.effort : null }
        : null,
      recent: Array.isArray(raw?.recent) ? raw.recent.filter((id): id is string => typeof id === 'string') : [],
    }
  } catch {
    return { choice: null, recent: [] }
  }
}

function saveModel(value: StoredModel) {
  try {
    localStorage.setItem(MODEL_KEY, JSON.stringify(value))
  } catch {
    // 存不住时只在这次打开里记得
  }
}

const storedModel = loadModel()

let recentMaterialsRequest: Promise<VkAgentMaterial[]> | null = null
// 取过(或正在取)摘要的任务;没取到(请求失败)的拿掉,下次再取
const detailsRequested = new Set<string>()

const nonce = () => crypto.randomUUID()
const isLive = (turn: AgentTurn) => turn.state === 'parsing' || turn.state === 'running'
const hasParsing = (conversation: AgentConversation) => conversation.materials.some((item) => item.state === 'parsing')

export const selectActiveConversation = (state: Pick<AgentState, 'conversations' | 'activeId'>) =>
  state.conversations.find((conversation) => conversation.id === state.activeId) ?? null

/** 正在等解析或在答的那个对话的 id;没有返回 null。 */
export const selectLiveConversationId = (state: Pick<AgentState, 'live'>) => state.live?.conversationId ?? null

/**
 * 问题里的链接:小红书的交给点点速览解析,其他平台的不提交(这一问里提示去视频解析)。
 * 链接都从问题里拿掉;只贴了小红书链接时问题是「提炼」。只贴了其他平台的链接时 answerable 为 false,
 * 不问模型,问题照原样显示。
 */
export function splitQuestion(text: string): { question: string; xhsLinks: string[]; otherLinks: string[]; answerable: boolean } {
  const xhsLinks: string[] = []
  const otherLinks: string[] = []
  for (const raw of text.match(LINK_PATTERN) ?? []) {
    const [link] = extractSources(raw).sources
    if (!link) continue
    const bucket = isXiaohongshuSource(link) ? xhsLinks : otherLinks
    if (!bucket.includes(link)) bucket.push(link)
  }
  const prose = text.replace(LINK_PATTERN, '').replace(/[ \t]{2,}/g, ' ').trim()
  return {
    question: prose || (xhsLinks.length > 0 ? REFINE_QUESTION : text),
    xhsLinks,
    otherLinks,
    answerable: !!prose || xhsLinks.length > 0,
  }
}

const EMPTY_TURNS: AgentTurn[] = []
const EMPTY_MATERIALS: AgentMaterial[] = []

export const useAgent = create<AgentState>((set, get) => ({
  conversations: [],
  activeId: null,
  live: null,
  baseUrl: undefined,
  modelChoice: storedModel.choice,
  recentModels: storedModel.recent,
  recentMaterials: null,
  materialDetails: {},
  history: { phase: 'memory', error: '' },

  setModelChoice: (choice, recentModels) => {
    saveModel({ choice, recent: recentModels })
    set({ modelChoice: choice, recentModels })
  },

  loadRecentMaterials: () => {
    if (!recentMaterialsRequest) {
      const request: Promise<VkAgentMaterial[]> = fetchVkAgentMaterials('', get().baseUrl)
        .then((items) => {
          if (recentMaterialsRequest === request) set({ recentMaterials: items })
          get().rememberMaterialDetails(items)
          return items
        })
        .finally(() => {
          if (recentMaterialsRequest === request) recentMaterialsRequest = null
        })
      recentMaterialsRequest = request
    }
    return recentMaterialsRequest
  },

  rememberMaterialDetails: (items) => {
    if (items.length === 0) return
    set((state) => {
      const materialDetails = { ...state.materialDetails }
      for (const item of items) materialDetails[item.job_id] = { excerpt: item.excerpt ?? '', chars: item.chars ?? null }
      return { materialDetails }
    })
  },

  loadMaterialDetails: (jobIds) => {
    const { materialDetails, baseUrl } = get()
    const missing = [...new Set(jobIds)].filter((jobId) => !materialDetails[jobId] && !detailsRequested.has(jobId))
    if (missing.length === 0) return
    missing.forEach((jobId) => detailsRequested.add(jobId))
    const run = epoch
    fetchVkAgentMaterialsByJob(missing, baseUrl).then(
      (items) => {
        if (run === epoch) get().rememberMaterialDetails(items)
      },
      () => {
        if (run === epoch) missing.forEach((jobId) => detailsRequested.delete(jobId))
      },
    )
  },

  ask: (text) => {
    const { live, activeId, conversations } = get()
    if (live || !text.trim()) return
    const { question, xhsLinks, otherLinks, answerable } = splitQuestion(text.trim())
    const now = Date.now()
    const current = conversations.find((item) => item.id === activeId)
    const conversationId = current?.id ?? nonce()
    // 贴的小红书链接加上已有素材超过上限:一条都不提交,这一问直接说明
    const kept = (current?.materials ?? []).filter((item) => item.state !== 'failed')
    const overflow = xhsLinks.filter((link) => !kept.some((item) => item.url === link)).length > MAX_AGENT_MATERIALS - kept.length
    const settled = !answerable || overflow
    const turn: AgentTurn = {
      id: nonce(), question, answer: '', state: overflow ? 'error' : settled ? 'done' : 'running', step: '',
      materials: [], skipped: [], otherLinks, costCny: null,
      error: overflow ? `一段对话最多 ${MAX_AGENT_MATERIALS} 条素材，这次贴的链接放不下` : '',
      startedAt: now,
      ...(settled ? { finishedAt: now } : {}),
    }
    set((state) => ({
      activeId: conversationId,
      live: settled ? state.live : { conversationId, turnId: turn.id, remoteId: null },
      conversations: current
        ? state.conversations.map((item) => (item.id === conversationId ? { ...item, updatedAt: now, turns: [...item.turns, turn] } : item))
        : [...state.conversations, {
          id: conversationId,
          // 打了字的第一问当名字;只贴了链接的按素材显示
          title: question === REFINE_QUESTION ? '' : conversationTitle(question),
          createdAt: now,
          updatedAt: now,
          materials: [],
          turns: [turn],
        }],
    }))
    if (settled) return
    if (xhsLinks.length > 0) void submitLinks(conversationId, turn.id, xhsLinks)
    else proceed(conversationId, turn.id)
  },

  // 停止:界面立刻定格,放开输入框;引擎那边已经在答的叫它停下
  stop: () => {
    const { live, baseUrl } = get()
    if (!live) return
    clearTimeout(turnTimer)
    turnTimer = undefined
    settle(live.conversationId, live.turnId, { state: 'stopped' })
    if (live.remoteId) void postVkAgentTurnCancel(live.remoteId, baseUrl).catch(() => {})
  },

  // 重新生成:把最后一问再问一次
  regenerate: () => {
    const conversation = selectActiveConversation(get())
    const last = conversation?.turns[conversation.turns.length - 1]
    if (!conversation || !last || get().live) return
    patchConversation(conversation.id, (item) => ({ turns: item.turns.slice(0, -1) }))
    get().ask(last.question)
  },

  newConversation: () => set({ activeId: null }),

  openConversation: (id) => {
    if (get().conversations.some((conversation) => conversation.id === id)) set({ activeId: id })
  },

  renameConversation: (id, title) => {
    const next = conversationTitle(title)
    if (next) patchConversation(id, (conversation) => (conversation.title === next ? null : { title: next }))
  },

  deleteConversation: (id) => {
    if (get().live?.conversationId === id) return
    set((state) => ({
      conversations: state.conversations.filter((conversation) => conversation.id !== id),
      activeId: state.activeId === id ? null : state.activeId,
    }))
  },

  retryHistory: () => {
    if (get().history.phase === 'error') void loadHistory()
  },

  addMaterials: (inputs) => {
    const current = selectActiveConversation(get())
    if (!current) {
      openWithMaterials(mergeMaterials([], inputs))
      return
    }
    patchConversation(current.id, (conversation) => {
      const materials = mergeMaterials(conversation.materials, inputs)
      return materials.length > conversation.materials.length ? { materials } : null
    })
  },

  removeMaterial: (jobId) => {
    const current = selectActiveConversation(get())
    if (!current) return
    patchConversation(current.id, (conversation) => ({ materials: conversation.materials.filter((item) => item.jobId !== jobId) }))
    // 等着的那条删掉了:剩下的都解析完就接着问
    continueParsingTurn()
  },

  handOver: (inputs) => {
    if (!openWithMaterials(mergeMaterials([], inputs))) return
    useAppStore.getState().setActiveModule('agent')
    // 另一段对话还在答时只建好对话,等它答完再点「提炼」
    get().ask(REFINE_QUESTION)
  },
}))

/** 把解析结果并进已有素材:按任务去重,一段对话最多 MAX_AGENT_MATERIALS 条(解析失败的不占名额),多出的不加。 */
function mergeMaterials(known: AgentMaterial[], inputs: AgentMaterialInput[]): AgentMaterial[] {
  const merged = [...known]
  let room = MAX_AGENT_MATERIALS - known.filter((item) => item.state !== 'failed').length
  for (const input of inputs) {
    if (room <= 0) break
    if (merged.some((item) => item.jobId === input.jobId)) continue
    merged.push({ ...input, state: 'ready' })
    room -= 1
  }
  return merged
}

/** 新建一段带着这些素材、还没问过的对话并打开;没有素材不建。 */
function openWithMaterials(materials: AgentMaterial[]): boolean {
  if (materials.length === 0) return false
  const now = Date.now()
  const id = nonce()
  useAgent.setState((state) => ({
    activeId: id,
    conversations: [...state.conversations, { id, title: '', createdAt: now, updatedAt: now, materials, turns: [] }],
  }))
  return true
}

/** 正在看的对话的各轮;新对话是空数组(同一个引用,不触发重渲染)。 */
export function useActiveTurns(): AgentTurn[] {
  return useAgent((state) => selectActiveConversation(state)?.turns ?? EMPTY_TURNS)
}

export function useActiveMaterials(): AgentMaterial[] {
  return useAgent((state) => selectActiveConversation(state)?.materials ?? EMPTY_MATERIALS)
}

// —— 一问的流程 ——
// 贴了小红书链接:逐条提交点点速览 → 素材「解析中」→ 这段对话的素材都解析完 → 发问题 → 每 400ms 取一次回答。
// 异步步骤醒来时先看 epoch(测试重置过就作废)和这一问是否还是正在进行的那一问(停止过就不再动它)。

let turnTimer: ReturnType<typeof setTimeout> | undefined
let jobTimer: ReturnType<typeof setTimeout> | undefined
// 正在逐条提交链接的那一问:提交完之前,前几条先解析完也不能提前发问题
let submittingTurnId: string | null = null
let epoch = 0

const store = () => useAgent.getState()
const isLiveTurn = (turnId: string) => store().live?.turnId === turnId

function patchConversation(id: string, patch: (conversation: AgentConversation) => Partial<AgentConversation> | null) {
  useAgent.setState((state) => {
    let changed = false
    const conversations = state.conversations.map((conversation) => {
      if (conversation.id !== id) return conversation
      const next = patch(conversation)
      if (!next) return conversation
      changed = true
      return { ...conversation, ...next }
    })
    return changed ? { conversations } : state
  })
}

function patchTurn(conversationId: string, turnId: string, patch: (turn: AgentTurn) => Partial<AgentTurn> | null) {
  patchConversation(conversationId, (conversation) => {
    let changed = false
    const turns = conversation.turns.map((turn) => {
      if (turn.id !== turnId) return turn
      const next = patch(turn)
      if (!next) return turn
      changed = true
      return { ...turn, ...next }
    })
    return changed ? { turns } : null
  })
}

/** 这一问结束(答完、停止、出错):定格,放开输入框。 */
function settle(conversationId: string, turnId: string, patch: Partial<AgentTurn>) {
  patchTurn(conversationId, turnId, (turn) => (isLive(turn) ? { ...patch, finishedAt: Date.now() } : null))
  if (isLiveTurn(turnId)) useAgent.setState({ live: null })
}

/** 这段对话还有在解析的素材就先等,否则直接问。 */
function proceed(conversationId: string, turnId: string) {
  const conversation = store().conversations.find((item) => item.id === conversationId)
  if (conversation && hasParsing(conversation)) {
    patchTurn(conversationId, turnId, () => ({ state: 'parsing', step: PARSING_STEP }))
    scheduleJobPoll()
    return
  }
  void startTurn(conversationId, turnId)
}

async function submitLinks(conversationId: string, turnId: string, links: string[]) {
  const current = epoch
  patchTurn(conversationId, turnId, () => ({ state: 'parsing', step: PARSING_STEP }))
  submittingTurnId = turnId
  // 一次贴进来的链接算一批,视频解析里归为一个任务编号
  const batchId = nonce()
  try {
    for (const url of links) {
      if (current !== epoch || !isLiveTurn(turnId)) return
      const conversation = store().conversations.find((item) => item.id === conversationId)
      // 这段对话里已经有这条链接(没失败的)就不再提交
      if (!conversation || conversation.materials.some((item) => item.url === url && item.state !== 'failed')) continue
      let jobId: string
      try {
        jobId = (await postVkJob({
          source: url,
          preset: 'quick-summary',
          provider_profile: XHS_DOT_PROFILE,
          user_metadata: { processing_strategy: 'auto' },
          idempotency_key: nonce(),
          client_job_id: nonce(),
          batch_id: batchId,
        }, store().baseUrl)).job_id
      } catch (error) {
        if (current === epoch) settle(conversationId, turnId, { state: 'error', error: `小红书链接没提交上：${vkErrorText(error, '任务提交失败')}` })
        return
      }
      if (current !== epoch) return
      patchConversation(conversationId, (item) => ({
        materials: [...item.materials, { jobId, title: url, url, parser: 'dot', batchId, state: 'parsing' }],
      }))
    }
  } finally {
    if (current === epoch) {
      submittingTurnId = null
      scheduleJobPoll()
    }
  }
  if (isLiveTurn(turnId)) proceed(conversationId, turnId)
}

async function startTurn(conversationId: string, turnId: string) {
  const current = epoch
  const conversation = store().conversations.find((item) => item.id === conversationId)
  const index = conversation?.turns.findIndex((item) => item.id === turnId) ?? -1
  if (!conversation || index < 0) return
  const ready = conversation.materials.filter((item) => item.state === 'ready')
  if (conversation.materials.length > 0 && ready.length === 0) {
    settle(conversationId, turnId, { state: 'error', error: '素材都没解析成功，没有能分析的内容' })
    return
  }
  const history = conversation.turns.slice(0, index)
    .filter((item) => item.state === 'done' && item.answer)
    .slice(-HISTORY_TURNS)
    .map((item) => ({ question: item.question, answer: item.answer.slice(0, HISTORY_ANSWER_MAX) }))
  patchTurn(conversationId, turnId, () => ({ state: 'running', step: '' }))
  const { baseUrl, modelChoice } = store()
  let remoteId: string
  try {
    remoteId = (await postVkAgentTurn({
      question: conversation.turns[index].question,
      ...(ready.length > 0 ? { job_ids: ready.map((item) => item.jobId) } : {}),
      ...(history.length > 0 ? { history } : {}),
      ...(modelChoice ? {
        channel_id: modelChoice.channelId,
        model_id: modelChoice.modelId,
        ...(modelChoice.effort ? { reasoning_effort: modelChoice.effort } : {}),
      } : {}),
    }, baseUrl)).turn_id
  } catch (error) {
    if (current === epoch && isLiveTurn(turnId)) settle(conversationId, turnId, { state: 'error', error: vkErrorText(error, '爪爪没能开始回答') })
    return
  }
  if (current !== epoch) return
  if (!isLiveTurn(turnId)) {
    // 请求在路上时点了停止
    void postVkAgentTurnCancel(remoteId, baseUrl).catch(() => {})
    return
  }
  useAgent.setState((state) => ({ live: state.live && { ...state.live, remoteId } }))
  // 没带素材问的:引擎检索到的几条记成这段对话的素材
  scheduleTurnPoll({ conversationId, turnId, remoteId, recordMaterials: ready.length === 0, failures: 0 })
}

type TurnPoll = { conversationId: string; turnId: string; remoteId: string; recordMaterials: boolean; failures: number }

function scheduleTurnPoll(poll: TurnPoll) {
  clearTimeout(turnTimer)
  turnTimer = setTimeout(() => {
    turnTimer = undefined
    void pollTurn(poll)
  }, TURN_POLL_MS)
}

async function pollTurn(poll: TurnPoll) {
  const current = epoch
  const stillLive = () => current === epoch && store().live?.remoteId === poll.remoteId
  let view: VkAgentTurn
  try {
    view = await fetchVkAgentTurn(poll.remoteId, store().baseUrl)
  } catch (error) {
    if (!stillLive()) return
    const gone = error instanceof HostRequestError && error.status === 404
    if (gone || poll.failures + 1 >= POLL_FAILURE_LIMIT) {
      settle(poll.conversationId, poll.turnId, {
        state: 'error',
        error: gone ? '解析引擎重启过，这一问没有答完' : vkErrorText(error, '回答获取失败'),
      })
      return
    }
    scheduleTurnPoll({ ...poll, failures: poll.failures + 1 })
    return
  }
  if (!stillLive()) return
  const recorded = applyTurnView(poll, view)
  if (FINISHED[view.status]) {
    useAgent.setState({ live: null })
  } else {
    scheduleTurnPoll({ ...poll, recordMaterials: poll.recordMaterials && !recorded, failures: 0 })
  }
}

// 引擎这一问的终态对应到对话里的状态;不在表里的都当还在答
const FINISHED: Partial<Record<string, AgentTurnState>> = { done: 'done', failed: 'error', cancelled: 'stopped' }

/** 把引擎的这一问写进对话;返回这次是否把检索到的素材记成了对话素材。 */
function applyTurnView(poll: TurnPoll, view: VkAgentTurn): boolean {
  const materials = (view.materials ?? []).map((item) => ({
    n: item.n, jobId: item.job_id, title: item.title, url: item.url, parser: item.parser,
  }))
  const skipped = (view.skipped ?? []).map((item) => ({ jobId: item.job_id, title: item.title, reason: item.reason }))
  const text = view.text ?? ''
  const step = view.step ?? ''
  const costCny = view.cost_cny ?? null
  const finished = FINISHED[view.status]
  patchTurn(poll.conversationId, poll.turnId, (turn) => {
    if (!isLive(turn)) return null
    const unchanged = !finished && turn.answer === text && turn.step === step && turn.costCny === costCny
      && turn.materials.length === materials.length && turn.skipped.length === skipped.length
    if (unchanged) return null
    return {
      answer: text,
      step,
      materials,
      skipped,
      costCny,
      ...(finished ? { state: finished, finishedAt: Date.now() } : {}),
      ...(finished === 'error' ? { error: view.error || '爪爪这次没有答出来' } : {}),
    }
  })
  if (!poll.recordMaterials || materials.length === 0) return false
  patchConversation(poll.conversationId, (conversation) => (conversation.materials.length > 0 ? null : {
    materials: materials.map(({ jobId, title, url, parser }): AgentMaterial => ({ jobId, title, url, parser, state: 'ready' })),
  }))
  return true
}

/** 正在等解析的那一问:对话的素材都解析完了就接着问。 */
function continueParsingTurn() {
  const { live, conversations } = store()
  if (!live || submittingTurnId === live.turnId) return
  const conversation = conversations.find((item) => item.id === live.conversationId)
  const turn = conversation?.turns.find((item) => item.id === live.turnId)
  if (!conversation || turn?.state !== 'parsing' || hasParsing(conversation)) return
  void startTurn(conversation.id, live.turnId)
}

function scheduleJobPoll(delay = JOB_POLL_MS) {
  if (jobTimer !== undefined) return
  jobTimer = setTimeout(() => {
    jobTimer = undefined
    void pollJobs()
  }, delay)
}

/** 解析中的素材:问一次视频解析,落定了就改成可用或解析失败。 */
async function pollJobs() {
  const current = epoch
  const parsing = [...new Set(store().conversations.flatMap((conversation) => conversation.materials
    .filter((item) => item.state === 'parsing')
    .map((item) => item.jobId)))]
  if (parsing.length === 0) return
  const { baseUrl } = store()
  const settled = new Map<string, Partial<AgentMaterial>>()
  await Promise.all(parsing.map(async (jobId) => {
    try {
      const job = await fetchVkJob(jobId, baseUrl)
      const state = batchState(job.status)
      const title = job.title?.trim()
      if (state === 'done' || state === 'partial') {
        settled.set(jobId, { state: 'ready', ...(title ? { title } : {}) })
      } else if (state === 'failed' || state === 'interrupted') {
        settled.set(jobId, {
          state: 'failed',
          ...(title ? { title } : {}),
          error: job.error?.trim() || (state === 'interrupted' ? '解析被中断了' : '解析没有完成'),
        })
      }
    } catch (error) {
      // 视频解析里查不到这条任务,不会再有结果;别的错误下一轮再问
      if (error instanceof HostRequestError && error.status === 404) settled.set(jobId, { state: 'failed', error: '视频解析里找不到这条任务' })
    }
  }))
  if (current !== epoch) return
  if (settled.size > 0) {
    useAgent.setState((state) => ({
      conversations: state.conversations.map((conversation) => (conversation.materials.some((item) => item.state === 'parsing' && settled.has(item.jobId))
        ? {
          ...conversation,
          materials: conversation.materials.map((item) => (item.state === 'parsing' && settled.has(item.jobId)
            ? { ...item, ...settled.get(item.jobId) }
            : item)),
        }
        : conversation)),
    }))
  }
  continueParsingTurn()
  if (store().conversations.some(hasParsing)) scheduleJobPoll()
}

// —— 存档 ——
// 权威存储是宿主上的文件。这里持有内存副本(就是 store 里的 conversations),有改动就去抖整份写回。
// 读回完成前不写:免得用一份不全的记录盖掉文件;读失败也不写,等用户重试。

let persistence: AgentHistoryPersistence | null = null
let saveTimer: ReturnType<typeof setTimeout> | undefined
let firstDirtyAt = 0
let saving = false
let dirty = false
let unsubscribe: (() => void) | null = null
let pagehideBound = false

const setHistory = (phase: AgentHistoryPhase, error = '') => useAgent.setState({ history: { phase, error } })

function schedulePersist(delay = SAVE_DEBOUNCE_MS) {
  if (!persistence || store().history.phase !== 'ready') return
  const now = Date.now()
  if (!dirty) {
    dirty = true
    firstDirtyAt = now
  }
  clearTimeout(saveTimer)
  const due = Math.min(now + delay, firstDirtyAt + SAVE_MAX_WAIT_MS)
  saveTimer = setTimeout(() => { void flushPersist() }, Math.max(0, due - now))
}

async function flushPersist() {
  clearTimeout(saveTimer)
  saveTimer = undefined
  if (!persistence || saving || !dirty || store().history.phase !== 'ready') return
  const target = persistence
  const current = epoch
  saving = true
  dirty = false
  let failed = false
  try {
    await target.save(serializeAgentHistory(store().conversations))
  } catch {
    failed = true
  }
  if (current !== epoch) return
  saving = false
  // 写的过程中又有新改动,或写失败了:排下一次(失败的隔一会儿再试,期间有新改动会提前)
  if (failed) dirty = true
  if (!dirty || saveTimer !== undefined) return
  if (failed) {
    firstDirtyAt = Date.now()
    saveTimer = setTimeout(() => { void flushPersist() }, SAVE_RETRY_MS)
  } else {
    schedulePersist(0)
  }
}

async function loadHistory() {
  const source = persistence
  if (!source) return
  const current = epoch
  setHistory('loading')
  try {
    const remote = await source.load()
    if (current !== epoch) return
    const stored = remote.exists ? readAgentHistory(remote.history) : []
    // 读回期间新建的对话(存档里没有)排在后面一起留下
    const storedIds = new Set(stored.map((conversation) => conversation.id))
    const fresh = store().conversations.filter((conversation) => !storedIds.has(conversation.id))
    useAgent.setState({ conversations: [...stored, ...fresh] })
    setHistory('ready')
    if (fresh.length > 0) schedulePersist(0)
    // 上次关应用时还在解析的小红书链接:接着等结果
    scheduleJobPoll(0)
  } catch (error) {
    if (current !== epoch) return
    setHistory('error', `读取爪爪对话记录失败：${error instanceof Error ? error.message : String(error)}`)
  }
}

/** 应用启动时调用:接上宿主,读回对话记录。baseUrl 是本地服务地址,提问和轮询都走它。 */
export function connectAgentHistory(next: AgentHistoryPersistence, baseUrl?: string): void {
  persistence = next
  useAgent.setState({ baseUrl })
  if (!unsubscribe) {
    unsubscribe = useAgent.subscribe((state, previous) => {
      if (state.conversations !== previous.conversations) schedulePersist()
    })
  }
  if (!pagehideBound && typeof window !== 'undefined') {
    pagehideBound = true
    window.addEventListener('pagehide', () => { void flushPersist() })
  }
  void loadHistory()
}

export function resetAgentForTests(): void {
  epoch += 1
  clearTimeout(saveTimer)
  saveTimer = undefined
  clearTimeout(turnTimer)
  turnTimer = undefined
  clearTimeout(jobTimer)
  jobTimer = undefined
  submittingTurnId = null
  saving = false
  dirty = false
  persistence = null
  unsubscribe?.()
  unsubscribe = null
  recentMaterialsRequest = null
  detailsRequested.clear()
  useAgent.setState({
    conversations: [], activeId: null, live: null, baseUrl: undefined, modelChoice: null, recentModels: [], recentMaterials: null,
    materialDetails: {},
    history: { phase: 'memory', error: '' },
  })
}
