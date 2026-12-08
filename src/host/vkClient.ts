// /vk/v1/* 的类型化客户端。React 永不直连 Python、永不接触 sidecar token——
// 一切经 Node Host 白名单代理(认证由 Node 注入)。错误映射沿用 HostRequestError。
import { HostRequestError } from './errors'
import { DEFAULT_BASE_URL } from './nodeBridgeHost'

/** 请求里选中「点点速览」的 provider_profile:小红书笔记交给点点总结,不走模型通道。 */
export const XHS_DOT_PROFILE = 'xiaohongshu_dot'

export interface VkHealth {
  status: string
  reasonCode: string
  summary: string
  detail?: string
  apiVersion: string | null
  packageVersion: string | null
  capabilities: VkRuntimeCapability[]
  checkedAt: string
  retryable: boolean
}

export interface VkRuntimeCapability {
  capability: string
  runtime: string
  detail: string | null
}

export interface VkProcessingRequest {
  schema_version: string
  source: string
  intent: string
  preset: string
  preset_version: string
  content_type: string
  media_policy: string
  output_targets: string[]
  language: string
  processing_depth?: string
  quality_profile?: string
  budget_profile: string
  provider_profile: string
  audit_requested: boolean
  requested_capabilities: string[]
  user_metadata: Record<string, unknown>
  max_cost_cny: number | null
  reasoning_effort?: string | null
}

export interface VkPreviewProjection {
  source: string
  preset: string
  content_type?: string
  media_policy?: string
  processing_depth?: string
  budget_profile?: string
  audit?: boolean
  capabilities?: string[]
  max_cost_cny?: number
  user_metadata?: Record<string, unknown>
  reasoning_effort?: string
  provider_profile?: string
}

export interface VkJobRow {
  job_id: string
  kind: string
  status: string
  submitted_at: string
  finished_at: string | null
  parent_job_id: string | null
  /** 同一次提交拆出的多条任务共用它;界面据此归为一个任务编号。 */
  batch_id?: string | null
  /** 这条任务跑的是哪个视频(公开请求里的第一行来源)。列表接口直接给,不在 request 里。 */
  source?: string
  /** 帖子标题。引擎知道时才带,采集前、旧引擎都没有。 */
  title?: string
  /** 不是默认值时才带,如点点速览的 XHS_DOT_PROFILE。 */
  provider_profile?: string
  cache_bypass: boolean
  run_id?: string
  cost_cny?: number
  /** Stable UI sequence assigned from the composite job id + start time key. */
  taskNumber?: number
  /** Root execution id used to fold retry attempts into one logical task row. */
  logicalTaskId?: string
  /** 重试链的根;与 logicalTaskId 分开——批量折行和重试折行的含义不同。 */
  retryRootId?: string
  /** 同一次提交拆出的多个视频,折成一行时挂在这里。单条任务为 undefined。 */
  batchMembers?: VkJobRow[]
  /** Fresh submission initiated from an existing task. */
  isRerun?: boolean
  /** Some list snapshots are enriched with the same opaque output ids as a detail view. */
  outputs?: Partial<VkJobOutputs>
}

export interface VkProductArtifact {
  preset: string
  schema_name: string
  sha256: string
  json: string
  markdown: string
}

export interface VkJobOutputs {
  note_path: string | null
  request_path: string | null
  audit_path: string | null
  product_artifacts: VkProductArtifact[]
}

export interface VkCapabilityResult {
  capability: string
  state: string
  reason: string | null
  artifact_ids?: string[]
  evidence_refs?: string[]
  schema_version?: string
}

export interface VkBudgetStop {
  reason: string
  stage?: string
  route?: string
  limit_cny: number | null
  actual_cost_cny: number | null
  estimated_next_call_cny?: number | null
}

export interface VkAutoRoute {
  route: string
  confidence?: number
  processing_depth?: 'quick' | 'balanced' | 'deep'
  media_policy?: string
  requested_capabilities?: string[]
  reason_codes?: string[]
}

export interface VkJobView {
  job_id: string
  kind: string
  status: string
  submitted_at: string
  finished_at: string | null
  cancel_requested?: boolean
  error?: string | null
  parent_job_id: string | null
  batch_id?: string | null
  /** 帖子标题。引擎知道时才带,采集前、旧引擎都没有。 */
  title?: string
  cache_bypass: boolean
  run_id?: string
  cost_cny?: number
  progress?: {
    model_calls?: number
    model_attempts?: VkModelAttempt[] | null
    stage_metrics?: VkStageMetric[] | null
    usage?: VkRunUsage | null
  } & Record<string, unknown>
  request_fingerprint?: string | null
  auto_route?: VkAutoRoute | null
  budget_stop?: VkBudgetStop | null
  capabilities?: VkCapabilityResult[]
  request?: { source?: string; preset?: string } & Record<string, unknown>
  outputs?: Partial<VkJobOutputs>
}

/** Jev(TypeSafe)调用在 model_attempts 里的接口风格,用来和大模型调用区分。 */
export const JEV_API_STYLE = 'typesafe_systemone'

export interface VkModelAttempt {
  attempt_number: number
  stage: string
  provider_route: string
  model_requested: string
  model_reported: string
  api_style: string
  retry_index: number
  latency_ms: number
  status: 'ok' | 'transient_error' | 'permanent_error' | 'schema_error' | string
  created_at: string
  switch_reason: 'previous_route_transient_error' | string | null
  transport_mode?: 'sse' | 'sync_fallback' | 'sync' | string
  response_headers_ms?: number | null
  first_event_ms?: number | null
  first_text_ms?: number | null
  stream_event_count?: number
  stream_event_types?: string
  first_reasoning_ms?: number | null
  last_event_type?: string | null
  last_event_ms?: number | null
  terminal_event_type?: string | null
  stream_done_received?: boolean
  max_output_tokens?: number | null
  reasoning_effort?: string | null
  upstream_response_id?: string | null
  request_may_still_run?: boolean
}

export interface VkStageMetric {
  stage: string
  status: string
  started_at?: string | null
  finished_at?: string | null
  elapsed_s: number | null
  input_tokens: number
  output_tokens: number
  cached_tokens: number
  model_calls: number
  /** 阶段 failed/quarantined/skipped 时引擎给的脱敏原因(最多 300 字),其余为 null;旧引擎不下发。 */
  error?: string | null
}

export interface VkRunUsage {
  input_tokens: number
  output_tokens: number
  cached_tokens: number
  model_calls: number
  cost_cny: number | null
  cost_status: 'estimated' | 'pending' | 'unknown' | string
}

export interface VkQueryCitation {
  document_id: string
  source_revision_id: string
  kind: string
  artifact_sha256: string
  [key: string]: unknown
}

export interface VkQueryAnswer {
  status: string
  answer: string
  citations?: VkQueryCitation[]
  [key: string]: unknown
}

// 1.3.0 契约:投影提交(全字段+原始 source)是正路;{"request": …} 保留给
// 干净源/upload: 的程序化通道。二者都必须携带幂等键与 client_job_id。
export type VkSubmitPayload = Record<string, unknown> & {
  idempotency_key: string
  client_job_id: string
  /** 一次提交多个视频时由前端生成、同批共用。 */
  batch_id?: string
  /** 与 batch_id 同时出现才有意义:这一批全部解析完成后自动串联成故事线。 */
  storyline?: boolean
}

// 历史任务 id 形如 `run:<run_id>`;冒号是 URL path 的合法字符(RFC 3986 pchar),
// encodeURIComponent 会把它变成 %3A 并被代理原样转发,vk 端就查无此 job 了。
function encodePathSegment(value: string): string {
  return encodeURIComponent(value).replace(/%3A/gi, ':')
}

async function parseVkResponse<T>(response: Response, fallback: string): Promise<T> {
  let body: unknown = null
  try {
    body = await response.json()
  } catch {
    body = null
  }
  if (!response.ok) {
    const record = (body ?? {}) as { error?: unknown; detail?: unknown; reasonCode?: unknown }
    const summary = typeof record.error === 'string' ? record.error : fallback
    throw new HostRequestError(
      summary,
      typeof record.detail === 'string' ? record.detail : undefined,
      response.status,
      typeof record.reasonCode === 'string' ? record.reasonCode : undefined,
    )
  }
  return body as T
}

/** 解析引擎还没装好或没接线:sidecar 代理对所有 /vk/v1 业务路由统一回 503 + 这两个稳定标识。 */
export function isVkEngineNotReady(error: unknown): boolean {
  return error instanceof HostRequestError
    && error.status === 503
    && (error.reasonCode === 'not-installed' || error.reasonCode === 'not-configured')
}

function jsonInit(payload: unknown): RequestInit {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }
}

export async function fetchVkHealth(baseUrl = DEFAULT_BASE_URL): Promise<VkHealth> {
  const response = await fetch(`${baseUrl}/vk/v1/health`)
  return parseVkResponse<VkHealth>(response, '视频解析健康检查失败')
}

export async function postVkPreview(
  projection: VkPreviewProjection,
  baseUrl = DEFAULT_BASE_URL,
): Promise<VkProcessingRequest> {
  const response = await fetch(`${baseUrl}/vk/v1/preview`, jsonInit(projection))
  return parseVkResponse<VkProcessingRequest>(response, '预检失败')
}

export interface VkJevConfig {
  id: string
  name: string
  masked_key: string
  enabled: boolean
  test_status?: string
  last_test_at?: string | null
  last_used_at?: string | null
  input_tokens?: number
  output_tokens?: number
  estimated_cost_usd?: number
}

export interface VkJevConfigsResult {
  configured: boolean
  model: string
  intent_tree_version: string
  configs: VkJevConfig[]
  active_id: string | null
  balance_status?: string
}

export async function fetchVkJevConfigs(baseUrl = DEFAULT_BASE_URL): Promise<VkJevConfigsResult> {
  const response = await fetch(`${baseUrl}/vk/v1/jev/configs`)
  return parseVkResponse(response, 'Jev 配置读取失败')
}

export async function saveVkJevConfigItem(name: string, apiKey: string, id?: string, baseUrl = DEFAULT_BASE_URL): Promise<VkJevConfigsResult> {
  const response = await fetch(`${baseUrl}/vk/v1/jev/configs${id ? `/${encodePathSegment(id)}` : ''}`, { ...jsonInit({ name, ...(apiKey ? { api_key: apiKey } : {}), ...(id ? { id } : {}) }), method: id ? 'PUT' : 'POST' })
  return parseVkResponse(response, 'Jev 配置保存失败')
}

async function postJevConfigAction(id: string, action: string, baseUrl = DEFAULT_BASE_URL): Promise<VkJevConfigsResult | { ok: boolean; model: string; message: string }> {
  const response = await fetch(`${baseUrl}/vk/v1/jev/configs/${encodePathSegment(id)}/${action}`, jsonInit({}))
  return parseVkResponse(response, 'Jev 配置操作失败')
}

export async function enableVkJevConfig(id: string, baseUrl = DEFAULT_BASE_URL): Promise<VkJevConfigsResult> {
  return await postJevConfigAction(id, 'enable', baseUrl) as VkJevConfigsResult
}

export async function deleteVkJevConfig(id: string, baseUrl = DEFAULT_BASE_URL): Promise<VkJevConfigsResult> {
  const response = await fetch(`${baseUrl}/vk/v1/jev/configs/${encodePathSegment(id)}`, { method: 'DELETE' })
  return parseVkResponse(response, 'Jev 配置删除失败')
}

export async function testVkJevConfig(id: string, baseUrl = DEFAULT_BASE_URL): Promise<{ ok: boolean; model: string; message: string }> {
  return await postJevConfigAction(id, 'test', baseUrl) as { ok: boolean; model: string; message: string }
}

export async function postVkJob(
  payload: VkSubmitPayload,
  baseUrl = DEFAULT_BASE_URL,
): Promise<{ job_id: string; kind: string }> {
  const response = await fetch(`${baseUrl}/vk/v1/jobs`, jsonInit(payload))
  return parseVkResponse(response, '任务提交失败')
}

export async function fetchVkJobs(baseUrl = DEFAULT_BASE_URL): Promise<VkJobRow[]> {
  const response = await fetch(`${baseUrl}/vk/v1/jobs`, { cache: 'no-store' })
  return parseVkResponse<VkJobRow[]>(response, '任务列表获取失败')
}

export async function fetchVkJob(jobId: string, baseUrl = DEFAULT_BASE_URL): Promise<VkJobView> {
  const response = await fetch(`${baseUrl}/vk/v1/jobs/${encodePathSegment(jobId)}`)
  return parseVkResponse<VkJobView>(response, '任务详情获取失败')
}

export type VkStorylineStatus = 'waiting' | 'queued' | 'running' | 'done' | 'partial' | 'skipped' | 'failed'

export interface VkStorylineRow {
  storyline_id: string
  batch_id: string
  status: VkStorylineStatus
  trigger: 'auto' | 'manual'
  requested_at: string
  started_at: string | null
  finished_at: string | null
  error: string | null
  reason: string | null
  storyline_count: number | null
  standalone_count: number | null
  cost_cny: number | null
  /** 观点对比的组数;旧记录、未运行完和失败时是 null,skipped 时是 0,旧版引擎没有这个键。 */
  comparison_count?: number | null
  /** 这次串联运行的 id,可用 `fetchVkJob(`run:${run_id}`)` 取进度;运行开始前(waiting/queued)为 null,旧版引擎没有这个键。 */
  run_id?: string | null
}

export interface VkStorylineMember {
  job_id: string
  run_id: string
  title: string
  url: string
  platform: string
  author: string | null
  published_at: string | null
  duration_ms: number
}

export interface VkStorylineEpisode {
  order: number
  job_id: string
  title: string
  url: string
  published_at: string | null
  role: string
  summary: string
}

export interface VkStorylineCallback {
  from_job_id: string
  from_time_ms: number
  to_job_id: string
  to_time_ms: number
  text: string
}

/** 某一集笔记里的术语;故事线汇总各集的术语,可能超过 5 个,由前端截取。 */
export interface VkStorylineTerm {
  term: string
  explanation: string
  in_video: string
  job_id: string
  video_title: string
}

/** 可执行清单的一条:看什么,以及看到之后视频的判断。 */
export type VkActionItem = { watch: string; meaning: string }

export interface VkStoryline {
  id: string
  title: string
  logline: string
  episodes: VkStorylineEpisode[]
  callbacks: VkStorylineCallback[]
  key_points: string[]
  open_threads: string[]
  /** 可执行清单:新版引擎是 {watch, meaning} 对象,旧结果文件里仍是字符串,更早的没有这个键。 */
  action_items?: Array<string | VkActionItem>
  /** 清单的写法:signals 是「观察什么 / 视频怎么看」两栏表,steps 是步骤;旧版引擎没有这个字段。 */
  action_style?: 'signals' | 'steps'
  /** 这条故事线笔记的生成结果;failed 时笔记只保留各集摘要,旧版引擎没有这个字段。 */
  note_status?: 'done' | 'failed'
  /** 这条故事线的完整 Markdown 笔记,查看器直接渲染它。 */
  markdown: string
  markdown_path: string
  /** 各集术语的并集;旧版引擎没有这个字段。 */
  terms?: VkStorylineTerm[]
}

export interface VkStorylineStandalone {
  job_id: string
  title: string
  url: string
  reason: string
}

export interface VkStorylineLink {
  source_job_id: string
  target_job_id: string
  relation: 'sequel' | 'callback' | 'expansion' | 'same_series'
  confidence: number
  evidence: Array<{ job_id: string; time_ms: number; quote: string }>
}

/** 不同博主谈同一件事时整理出的一组观点对比。 */
export interface VkComparison {
  id: string
  title: string
  logline: string
  members: Array<{ job_id: string; title: string; url: string; author: string | null }>
  common_points: Array<{ text: string; job_ids: string[] }>
  differences: Array<{ aspect: string; positions: Array<{ job_id: string; view: string }> }>
  unique_points: Array<{ job_id: string; text: string }>
  action_items: Array<string | VkActionItem>
  /** 清单的写法:signals 是「观察什么 / 视频怎么看」两栏表,steps 是步骤;旧版引擎没有这个字段。 */
  action_style?: 'signals' | 'steps'
  /** 这组对比的完整 Markdown 笔记,查看器直接渲染它。 */
  markdown: string
  markdown_path: string
  /** 各视频术语的并集;引擎未提供时没有这个字段。 */
  terms?: VkStorylineTerm[]
}

/** 结果文件内容(schema_version: storyline_result@1)。 */
export interface VkStorylineResult {
  schema_version: string
  storyline_id: string
  batch_id: string
  generated_at: string
  status: 'done' | 'partial' | 'skipped'
  reason: string | null
  members: VkStorylineMember[]
  storylines: VkStoryline[]
  standalone: VkStorylineStandalone[]
  links: VkStorylineLink[]
  /** 旧结果没有这个键,按空处理。 */
  comparisons?: VkComparison[]
}

export type VkStorylineView = VkStorylineRow & {
  /** status 为 done/partial/skipped 时才有。 */
  result: VkStorylineResult | null
}

/** 手动发起一批的串联;新建返回 201、已有进行中的返回 200,形状相同。 */
export async function postVkStoryline(
  batchId: string,
  baseUrl = DEFAULT_BASE_URL,
): Promise<{ storyline_id: string; status: VkStorylineStatus }> {
  const response = await fetch(`${baseUrl}/vk/v1/storylines`, jsonInit({ batch_id: batchId }))
  return parseVkResponse(response, '串联提交失败')
}

/** 新的在前;不带 batchId 返回全部。旧版引擎没有这个接口,会以 404 抛出。 */
export async function fetchVkStorylines(batchId?: string, baseUrl = DEFAULT_BASE_URL): Promise<VkStorylineRow[]> {
  const query = batchId ? `?batch_id=${encodeURIComponent(batchId)}` : ''
  const response = await fetch(`${baseUrl}/vk/v1/storylines${query}`, { cache: 'no-store' })
  return parseVkResponse<VkStorylineRow[]>(response, '串联记录获取失败')
}

export async function fetchVkStoryline(storylineId: string, baseUrl = DEFAULT_BASE_URL): Promise<VkStorylineView> {
  const response = await fetch(`${baseUrl}/vk/v1/storylines/${encodePathSegment(storylineId)}`)
  return parseVkResponse<VkStorylineView>(response, '串联结果获取失败')
}

export async function postVkJobAction(
  jobId: string,
  action: 'cancel' | 'retry' | 'refresh',
  baseUrl = DEFAULT_BASE_URL,
): Promise<Record<string, unknown>> {
  const response = await fetch(
    `${baseUrl}/vk/v1/jobs/${encodePathSegment(jobId)}/${action}`,
    jsonInit({}),
  )
  return parseVkResponse(response, '任务操作失败')
}

/** 整批停止:引擎一次停掉批里所有进行中的小任务,返回实际被停的 job_id(没有可停的为空数组)。 */
export async function postVkBatchCancel(
  batchId: string,
  baseUrl = DEFAULT_BASE_URL,
): Promise<{ cancelled: string[] }> {
  const response = await fetch(
    `${baseUrl}/vk/v1/batches/${encodePathSegment(batchId)}/cancel`,
    jsonInit({}),
  )
  return parseVkResponse(response, '任务操作失败')
}

/** 后台预加载语音模型:引擎立即回 202,模型在后台线程里加载;重复调用只回当前状态。 */
export async function postVkAsrPrepare(baseUrl = DEFAULT_BASE_URL): Promise<{ state: 'loading' | 'ready' | 'failed' }> {
  const response = await fetch(`${baseUrl}/vk/v1/asr/prepare`, jsonInit({}))
  return parseVkResponse(response, '语音模型预加载失败')
}

export async function fetchVkDiagnostic(baseUrl = DEFAULT_BASE_URL): Promise<Record<string, unknown>> {
  const response = await fetch(`${baseUrl}/vk/v1/diagnostic`)
  return parseVkResponse(response, '诊断获取失败')
}

export async function postVkQuery(text: string, baseUrl = DEFAULT_BASE_URL): Promise<VkQueryAnswer> {
  const response = await fetch(`${baseUrl}/vk/v1/query`, jsonInit({ query: text }))
  return parseVkResponse<VkQueryAnswer>(response, '知识库查询失败')
}

/** 笔记的来源:点点速览,或模型管线。 */
export type VkAgentParser = 'dot' | 'model'

/** 能交给爪爪分析的一条解析结果:已完成且有笔记,同一来源只给最近一次。 */
export interface VkAgentMaterial {
  job_id: string
  batch_id: string | null
  title: string
  url: string
  platform: string
  parser: VkAgentParser
  finished_at: string
  /** 笔记开头的纯文本(引擎 1.20.0 起才有)。 */
  excerpt?: string
  /** 清理后笔记正文的字数;一问里素材太长时交给模型的会截短(引擎 1.23.0 起才有)。 */
  chars?: number
}

/** 这一问实际用上的素材;回答里的 [n] 对应这里的 n。 */
export interface VkAgentTurnMaterial {
  n: number
  job_id: string
  title: string
  url: string
  parser: VkAgentParser
}

export interface VkAgentTurnRequest {
  question: string
  /** 最多 12 个;不给时引擎自己按问题检索 5 条。 */
  job_ids?: string[]
  history?: { question: string; answer: string }[]
  /** 这一问只用这个通道;不给时走深度分析。引擎 1.21.0 起才认。 */
  channel_id?: string
  /** 在 channel_id 那个通道上换用的模型和推理强度;不给时用通道自己配的。引擎 1.22.0 起才认。 */
  model_id?: string
  reasoning_effort?: string
}

export type VkAgentTurnStatus = 'running' | 'done' | 'failed' | 'cancelled'

export interface VkAgentTurn {
  turn_id: string
  status: VkAgentTurnStatus
  step: string
  /** 到目前为止的全文;每次整段替换,不是增量。 */
  text: string
  materials: VkAgentTurnMaterial[]
  /** 给了但没用上的素材(没有笔记等)。 */
  skipped: { job_id: string; title: string; reason: string }[]
  cost_cny: number | null
  error: string | null
}

/** 已完成的解析结果。q 为空时按完成时间倒序,不为空时按相关度排。 */
export async function fetchVkAgentMaterials(
  query = '',
  baseUrl = DEFAULT_BASE_URL,
): Promise<VkAgentMaterial[]> {
  const params = new URLSearchParams()
  if (query.trim()) params.set('q', query.trim())
  const search = params.toString()
  const response = await fetch(`${baseUrl}/vk/v1/agent/materials${search ? `?${search}` : ''}`, { cache: 'no-store' })
  return parseVkResponse<VkAgentMaterial[]>(response, '解析结果列表获取失败')
}

/** 按任务 id 取这些解析结果(素材卡片用);没完成或没有笔记的不在其中。引擎 1.23.0 以前不认 job_ids,回的是最近完成的。 */
export async function fetchVkAgentMaterialsByJob(
  jobIds: string[],
  baseUrl = DEFAULT_BASE_URL,
): Promise<VkAgentMaterial[]> {
  const params = new URLSearchParams({ job_ids: jobIds.join(',') })
  const response = await fetch(`${baseUrl}/vk/v1/agent/materials?${params}`, { cache: 'no-store' })
  return parseVkResponse<VkAgentMaterial[]>(response, '解析结果获取失败')
}

/** 提一问:引擎回 202 {turn_id},回答在后台生成,用 fetchVkAgentTurn 轮询。 */
export async function postVkAgentTurn(
  request: VkAgentTurnRequest,
  baseUrl = DEFAULT_BASE_URL,
): Promise<{ turn_id: string }> {
  const response = await fetch(`${baseUrl}/vk/v1/agent/turns`, jsonInit(request))
  return parseVkResponse(response, '爪爪没能开始回答')
}

/** 引擎重启后旧的 turn_id 以 404 抛出。 */
export async function fetchVkAgentTurn(turnId: string, baseUrl = DEFAULT_BASE_URL): Promise<VkAgentTurn> {
  const response = await fetch(`${baseUrl}/vk/v1/agent/turns/${encodePathSegment(turnId)}`, { cache: 'no-store' })
  return parseVkResponse<VkAgentTurn>(response, '回答获取失败')
}

export async function postVkAgentTurnCancel(
  turnId: string,
  baseUrl = DEFAULT_BASE_URL,
): Promise<{ cancelled: boolean }> {
  const response = await fetch(`${baseUrl}/vk/v1/agent/turns/${encodePathSegment(turnId)}/cancel`, jsonInit({}))
  return parseVkResponse(response, '停止失败')
}

export interface VkRuntimeStatus {
  state: string
  version: string | null
  reasonCode: string | null
  summary: string
  log: string[]
  checkedAt: string
  source?: string | null
  pythonPath?: string | null
  capabilities?: VkRuntimeCapability[]
  extras?: string[]
  current?: boolean
  legacyUnreproducible?: boolean
}

/** 解析引擎已装好且是当前版本(installed + current:true)。视频解析页与首页清单共用。 */
export function isVkRuntimeSettled(runtime: VkRuntimeStatus | null | undefined): boolean {
  return runtime?.state === 'installed' && runtime.current === true
}

export interface VkRuntimeCandidate {
  pythonPath: string
  source: string
  version: string | null
  apiVersion: string | null
  schemaVersion: string | null
  capabilities: VkRuntimeCapability[]
  compatible: boolean
  reason: string | null
  active?: boolean
}

export interface VkRuntimeDetectResponse {
  candidates: VkRuntimeCandidate[]
  checkedAt: string
}

export interface VkRuntimeVersion {
  version: string
  installedAt: string | null
  extras: string[]
  active: boolean
  current: boolean
  legacyUnreproducible: boolean
  retainedForRollback: boolean
  removable: boolean
  sizeBytes: number
}

export interface VkRuntimeVersionsResponse {
  versions: VkRuntimeVersion[]
  reclaimableBytes: number
  checkedAt: string
  removed?: Array<{ version: string; sizeBytes: number }>
  reclaimedBytes?: number
}

export interface VkCapabilityPack {
  id: 'local-asr' | 'precision-transcript'
  name: string
  description: string
  size_label: string
  state: 'not-installed' | 'installing' | 'installed' | 'partial' | 'unavailable'
  detail: string
  installed_extras: string[]
  extras?: string[]
  dependencies_installed?: boolean
  model_downloaded?: boolean | null
  local_cache_state?: 'verified' | 'available' | 'partial' | 'missing' | 'unknown' | null
  local_cache_files?: { reusable: number; total: number } | null
}

export interface VkCapabilityPacksResponse {
  packs: VkCapabilityPack[]
  checked_at: string
}

export async function fetchVkRuntimeStatus(baseUrl = DEFAULT_BASE_URL): Promise<VkRuntimeStatus> {
  const response = await fetch(`${baseUrl}/vk/v1/runtime/status`)
  return parseVkResponse<VkRuntimeStatus>(response, '解析引擎状态获取失败')
}

export async function fetchVkRuntimeVersions(baseUrl = DEFAULT_BASE_URL): Promise<VkRuntimeVersionsResponse> {
  const response = await fetch(`${baseUrl}/vk/v1/runtime/versions`)
  return parseVkResponse<VkRuntimeVersionsResponse>(response, '解析引擎版本获取失败')
}

export async function postVkRuntimeRollback(
  version: string, baseUrl = DEFAULT_BASE_URL,
): Promise<VkRuntimeStatus> {
  const response = await fetch(`${baseUrl}/vk/v1/runtime/rollback`, jsonInit({ version }))
  return parseVkResponse<VkRuntimeStatus>(response, '解析引擎回滚失败')
}

export async function postVkRuntimeCleanup(baseUrl = DEFAULT_BASE_URL): Promise<VkRuntimeVersionsResponse> {
  const response = await fetch(`${baseUrl}/vk/v1/runtime/cleanup`, jsonInit({}))
  return parseVkResponse<VkRuntimeVersionsResponse>(response, '解析引擎清理失败')
}

/** rebuild=true 才会在**已装**状态下真正重建;否则 Host 按幂等处理、直接返回现状。 */
export async function postVkRuntimeInstall(
  baseUrl = DEFAULT_BASE_URL,
  { rebuild = false }: { rebuild?: boolean } = {},
): Promise<VkRuntimeStatus> {
  const response = await fetch(`${baseUrl}/vk/v1/runtime/install`, jsonInit({ rebuild }))
  return parseVkResponse<VkRuntimeStatus>(response, '解析引擎安装启动失败')
}

export async function postVkRuntimeDetect(baseUrl = DEFAULT_BASE_URL): Promise<VkRuntimeDetectResponse> {
  const response = await fetch(`${baseUrl}/vk/v1/runtime/detect`, jsonInit({}))
  return parseVkResponse<VkRuntimeDetectResponse>(response, '已有环境检测失败')
}

export async function postVkRuntimeAdopt(pythonPath: string, baseUrl = DEFAULT_BASE_URL): Promise<VkRuntimeStatus> {
  const response = await fetch(`${baseUrl}/vk/v1/runtime/adopt`, jsonInit({ pythonPath }))
  return parseVkResponse<VkRuntimeStatus>(response, '已有环境接入失败')
}

export async function fetchVkCapabilityPacks(baseUrl = DEFAULT_BASE_URL): Promise<VkCapabilityPacksResponse> {
  const response = await fetch(`${baseUrl}/vk/v1/capability-packs`)
  return parseVkResponse<VkCapabilityPacksResponse>(response, '能力包状态获取失败')
}

export async function postVkCapabilityPackInstall(
  packId: VkCapabilityPack['id'], baseUrl = DEFAULT_BASE_URL,
): Promise<VkRuntimeStatus> {
  const response = await fetch(`${baseUrl}/vk/v1/capability-packs/install`, jsonInit({ pack_id: packId }))
  return parseVkResponse<VkRuntimeStatus>(response, '能力包安装启动失败')
}

export function vkOutputPath(outputId: string): string {
  return `/vk/v1/outputs/${encodeURIComponent(outputId)}`
}

export function vkOutputUrl(outputId: string, baseUrl = DEFAULT_BASE_URL): string {
  return `${baseUrl}${vkOutputPath(outputId)}`
}

export async function fetchVkOutputText(outputId: string, baseUrl = DEFAULT_BASE_URL): Promise<string> {
  const response = await fetch(`${baseUrl}${vkOutputPath(outputId)}`)
  if (!response.ok) throw new HostRequestError('产物读取失败', undefined, response.status)
  return response.text()
}

/** 笔记配图的输出键是 figure-<文件内容哈希前 12 位>,挂在产生它的任务 id 下。 */
export function vkFigureUrl(jobId: string, name: string, baseUrl = DEFAULT_BASE_URL): string {
  return `${baseUrl}/vk/v1/outputs/${encodePathSegment(jobId)}/figure-${encodePathSegment(name)}`
}

// <img src> 不带 Origin,会被 Host 白名单拒绝,配图只能 fetch 成 blob 再显示。
export async function fetchVkFigure(jobId: string, name: string, baseUrl = DEFAULT_BASE_URL): Promise<Blob> {
  const response = await fetch(vkFigureUrl(jobId, name, baseUrl))
  if (!response.ok) throw new HostRequestError('配图读取失败', undefined, response.status)
  return response.blob()
}

/** 行情图可切换的 K 线周期,按从细到粗排。 */
export type VkChartInterval = '15m' | '1h' | '4h' | 'day' | 'week' | 'month'

/** 博主说到的一段时间;kind 区分已发生的行情和预测的行情。 */
export interface VkChartBand {
  from: string
  to: string
  label: string
  kind: 'past' | 'forecast'
}

/** 博主说到的价位或价位区间;drawable 为 false 表示单位与本图不同,不能画在图上。 */
export interface VkChartLevel {
  low: number
  high: number | null
  label: string
  drawable: boolean
}

/** 日、周、月的 time 是 YYYY-MM-DD,分钟级是把北京时间钟面当作 UTC 编码的整数秒。 */
export interface VkChartBar {
  time: string | number
  open: number
  high: number
  low: number
  close: number
}

/** 笔记里行情图的 JSON(引擎 charts/<12 位十六进制>.json)。 */
export interface VkChart {
  title: string
  symbol: string
  market: string
  source: string
  period: string
  bars: Array<VkChartBar & { time: string }>
  marker: { time: string; label: string }
  visible: { from: string; to: string }
  tradingview_url?: string | null
  intervals?: VkChartInterval[]
  bands?: VkChartBand[]
  levels?: VkChartLevel[]
}

/** 同一张图换一个 K 线周期后的数据;first / last 是数据覆盖的起止(分钟级带时分)。 */
export interface VkChartBars {
  period: VkChartInterval
  bars: VkChartBar[]
  first: string
  last: string
}

/** 行情图的取回地址:挂在产生它的任务下,name 是文件内容哈希的前 12 位。 */
export function vkChartUrl(jobId: string, name: string, baseUrl = DEFAULT_BASE_URL): string {
  return `${baseUrl}/vk/v1/jobs/${encodePathSegment(jobId)}/charts/${encodePathSegment(name)}`
}

export async function fetchVkChart(jobId: string, name: string, baseUrl = DEFAULT_BASE_URL): Promise<VkChart> {
  const chart = await parseVkResponse<VkChart>(await fetch(vkChartUrl(jobId, name, baseUrl)), '行情图读取失败')
  if (!chart || !Array.isArray(chart.bars) || chart.bars.length === 0) throw new HostRequestError('行情图内容不完整')
  return chart
}

export function vkChartBarsUrl(jobId: string, name: string, period: VkChartInterval, baseUrl = DEFAULT_BASE_URL): string {
  return `${vkChartUrl(jobId, name, baseUrl)}/bars?period=${encodeURIComponent(period)}`
}

export async function fetchVkChartBars(
  jobId: string,
  name: string,
  period: VkChartInterval,
  baseUrl = DEFAULT_BASE_URL,
): Promise<VkChartBars> {
  const data = await parseVkResponse<VkChartBars>(await fetch(vkChartBarsUrl(jobId, name, period, baseUrl)), '行情数据读取失败')
  if (!data || !Array.isArray(data.bars) || data.bars.length === 0) throw new HostRequestError('行情数据为空')
  return data
}

/**
 * 笔记里生成时的预测核验行 → 用最新行情重算后的行(都不含引用块的 `> ` 前缀)。
 * 引擎取不到行情的核验不在其中;任务不存在或请求失败时抛错,调用方按原文显示。
 */
export async function fetchVkForecasts(jobId: string, baseUrl = DEFAULT_BASE_URL): Promise<Record<string, string>> {
  const data = await parseVkResponse<{ lines?: Record<string, unknown> }>(
    await fetch(`${baseUrl}/vk/v1/jobs/${encodePathSegment(jobId)}/forecasts`),
    '预测核验刷新失败',
  )
  const lines: Record<string, string> = {}
  for (const [stale, fresh] of Object.entries(data?.lines ?? {})) {
    if (typeof fresh === 'string' && fresh) lines[stale] = fresh
  }
  return lines
}

// 产物下载:fetch(带 Origin,过 Host 白名单)→ blob → 对象 URL 新开页。
// window.open 直链不带 fetch 语义,统一走这里。
export async function downloadVkOutput(outputId: string, baseUrl = DEFAULT_BASE_URL): Promise<void> {
  const response = await fetch(`${baseUrl}${vkOutputPath(outputId)}`)
  if (!response.ok) throw new HostRequestError('产物下载失败', undefined, response.status)
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  window.open(url, '_blank', 'noopener')
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

// —— 模型通道配置(sidecar api 1.5.0)——
// 前端**不持有** key:读回来的只有「有没有、从哪来」。明文只在用户点「显示」时
// 单独取一次(revealVkProviderKey),不入 store、不落 localStorage。

export interface VkChannel {
  id: string
  name: string
  base_url: string
  model_id: string
  key_env: string
  /** 接口风格 —— 决定打 /chat/completions 还是 /responses,以及用哪种认证头。 */
  api_style: string
  /** 有可用 key(应用内存过 或 环境变量里有);永远不是 key 本身。 */
  key_stored: boolean
  /** 存过的 key 的打码值(sk-xxx••••••xxxx)。空输入框会被当成"没设过",所以要看得见。 */
  key_masked: string
  /** 来自系统环境变量 —— 它优先级更高,用户要改得去环境变量而不是这张表单。 */
  key_from_environment: boolean
  /** 与本条已存 key 值相同的其他通道 id(按通道顺序);本条没有 key 时为空。
   *  旧版引擎不返回这个字段:引擎靠用户点「立即更新」升级,前端可能先于它。 */
  key_shared_with?: string[]
  reasoning_effort: string
  reasoning_effort_explicit: boolean
  extra_headers: Record<string, string>
  enabled: boolean
}

export interface VkImportableChannel {
  id: string
  name: string
  base_url: string
  model_id: string
  key_env: string
  key_stored: boolean
}

/** cc-switch 里的一条中转站配置。**只有打码 key** —— 明文得单独按 ref 取一次。 */
export interface VkCcSwitchCandidate {
  ref: string
  name: string
  /** codex / claude —— 决定了它的接口风格,界面上顺带说明来源。 */
  app_type: string
  base_url: string
  model_id: string
  api_style: string
  /** cc-switch 里当前正在用的那条。 */
  is_current: boolean
  masked_key: string
  website_url: string
}

export interface VkCcSwitchScan {
  available: boolean
  path: string
  /** 读不到时的人话原因(没装 / 正被锁住)。 */
  reason: string
  /** 认得出但导不了的,附原因 —— 比让它凭空消失强。 */
  skipped: string[]
  candidates: VkCcSwitchCandidate[]
}

export interface VkCcSwitchImportResult {
  channel: {
    id: string
    name: string
    base_url: string
    model_id: string
    key_env: string
    api_style: string
    extra_headers: Record<string, string>
  }
  api_key: string
}

export interface VkProviderSettings {
  channels: VkChannel[]
  /** 角色 → 实际生效的通道 id(未显式指派时是默认通道)。 */
  roles: Record<string, string | null>
  /** 只含**显式**指派 —— 界面据此区分「指定了」与「跟随默认」。 */
  role_assignments: Record<string, string>
  /** 角色 → 用户显式排序的备用通道，不含主通道。 */
  role_fallbacks: Record<string, string[]>
  role_composite_enabled: Record<string, boolean>
  /** 角色 → 实际可用的完整顺序（主通道在前）。 */
  role_routes: Record<string, string[]>
  /** 同一上游等不会阻止保存、但会削弱冗余的提醒。 */
  role_route_warnings: Record<string, string[]>
  role_labels: Record<string, string>
  role_hints: Record<string, string>
  /** 还没指到通道的角色 —— 界面据此点名,而不是笼统说"没配好"。 */
  unassigned_roles: string[]
  api_styles: { id: string; label: string }[]
  importable: VkImportableChannel[]
  cc_switch: VkCcSwitchScan
  configured: boolean
  cost_tracking?: boolean
}

export interface VkProviderTestResult {
  ok: boolean
  reason_code: string
  message: string
  fix_hint?: string | null
  retryable?: boolean
  detail?: string | null
  models?: string[]
  /** Optional per-model friendly labels keyed by the original model ID. */
  model_labels?: Record<string, string>
  /** Optional per-model capability metadata returned by compatible providers' /models extensions. */
  reasoning_efforts?: Record<string, string[]>
  base_url?: string
  normalization_notes?: string[]
  key_stored?: boolean
  generation_probe?: {
    ok: boolean
    reason_code: string
    message: string
    model_reported: string
    transport_mode: 'sse' | 'sync_fallback' | 'sync' | string
    response_headers_ms: number | null
    first_event_ms: number | null
    first_text_ms: number | null
    total_ms: number
    stream_event_count: number
    upstream_response_id: string | null
    request_may_still_run: boolean
  }
}

export interface VkProviderSaveResult {
  saved: boolean
  normalization_notes: string[]
  keys_written: string[]
  keys_injected: string[]
  configured: boolean
}

/** 每条通道可带 api_key:**不传该字段 = 不改动已存的那把**;传空串 = 清除。 */
export interface VkChannelPayload {
  id: string
  name: string
  base_url: string
  model_id: string
  key_env: string
  api_style?: string
  reasoning_effort?: string | null
  extra_headers?: Record<string, string>
  enabled?: boolean
  api_key?: string
}

export interface VkRevealResult {
  key_env: string
  found: boolean
  api_key?: string
  source: 'stored' | 'environment' | null
}

export async function fetchVkProviderSettings(baseUrl = DEFAULT_BASE_URL): Promise<VkProviderSettings> {
  const response = await fetch(`${baseUrl}/vk/v1/providers`)
  return parseVkResponse<VkProviderSettings>(response, '模型配置读取失败')
}

/**
 * 「模型配置已完成」的判定,视频解析页与首页「开始使用」清单共用这一份。
 * 问不到(引擎没准备好、网络问题)时两项都是 null —— 不冒充"已配置"。
 */
export async function fetchVkProviderStatus(
  baseUrl = DEFAULT_BASE_URL,
): Promise<{ configured: boolean | null; costTracking: boolean | null; settings: VkProviderSettings | null }> {
  try {
    const settings = await fetchVkProviderSettings(baseUrl)
    return { configured: settings.configured, costTracking: settings.cost_tracking ?? false, settings }
  } catch {
    return { configured: null, costTracking: null, settings: null }
  }
}

export async function saveVkProviderSettings(
  payload: {
    channels: VkChannelPayload[]
    roles?: Record<string, string>
    role_fallbacks?: Record<string, string[]>
    role_composite_enabled?: Record<string, boolean>
  },
  baseUrl = DEFAULT_BASE_URL,
): Promise<VkProviderSaveResult> {
  const response = await fetch(`${baseUrl}/vk/v1/providers`, jsonInit(payload))
  return parseVkResponse<VkProviderSaveResult>(response, '模型配置保存失败')
}

export async function testVkProvider(
  payload: {
    base_url: string
    key_env?: string
    api_key?: string
    api_style?: string
    probe_generation?: boolean
    model_id?: string
    reasoning_effort?: string
    extra_headers?: Record<string, string>
  },
  baseUrl = DEFAULT_BASE_URL,
): Promise<VkProviderTestResult> {
  const response = await fetch(`${baseUrl}/vk/v1/providers/test`, jsonInit(payload))
  return parseVkResponse<VkProviderTestResult>(response, '连接测试失败')
}

/** 明文 key 的**唯一**取处 —— 只在用户点「显示」时调用。 */
export async function revealVkProviderKey(
  keyEnv: string, baseUrl = DEFAULT_BASE_URL,
): Promise<VkRevealResult> {
  const response = await fetch(`${baseUrl}/vk/v1/providers/reveal`, jsonInit({ key_env: keyEnv }))
  return parseVkResponse<VkRevealResult>(response, '读取 key 失败')
}

/** 按 ref 取一条 cc-switch 配置(含明文 key)填进表单。仍需用户按「保存」才落盘。 */
export async function importVkCcSwitchChannel(
  ref: string, takenIds: string[] = [], baseUrl = DEFAULT_BASE_URL,
): Promise<VkCcSwitchImportResult> {
  const response = await fetch(
    `${baseUrl}/vk/v1/providers/cc-switch`, jsonInit({ ref, taken_ids: takenIds }),
  )
  return parseVkResponse<VkCcSwitchImportResult>(response, '从 cc-switch 导入失败')
}
