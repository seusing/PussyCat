import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PanelRightClose, PanelRightOpen } from 'lucide-react'
import AppShell from './components/AppShell'
import { SiteCommandNav } from './features/nav/SiteCommandNav'
import { CommandConfig } from './features/config/CommandConfig'
import { RunPanel } from './features/runs/RunPanel'
import { ModuleErrorBoundary } from './components/ModuleErrorBoundary'
import { AcknowledgeDialog } from './features/config/AcknowledgeDialog'
import { useAppStore, isTerminal, activeRunCount, commandTabs, MANUAL_RUN_CONCURRENCY } from './store/appStore'
import { buildArgv } from './data/command'
import { createMockHost } from './host/mockHost'
import { demoCharts, demoTrending } from './host/mockTrends'
import { snapshotCatalogSource, type CatalogSource } from './host'
import { validate } from './features/config/validation'
import { LoginStatusPanel } from './features/login/LoginStatusPanel'
import { VkPanel } from './features/vk/VkPanel'
import { VkProviderForm } from './features/vk/VkProviderForm'
import { VkTaskDetailSidebar } from './features/vk/VkTaskDetailSidebar'
import { InspirationPanel } from './features/inspiration/InspirationPanel'
import { AgentPanel } from './features/agent/AgentPanel'
import { TrendsPanel } from './features/trends/TrendsPanel'
import { useCharts } from './features/trends/chartsStore'
import { useTrends } from './features/trends/trendsStore'
import { isTrendsRunId } from './features/trends/trendsProtocol'
import { fetchTrending } from './features/trends/trending'
import {
  isLoginCheckRunId, loginCheckFailure, loginCheckRunId, parseWhoamiResult, siteOfLoginCheckRunId,
} from './data/loginStatus'
import type { CommandManifest } from './data/types'
import type { HostBridge } from './host/types'
import { HostRequestError } from './host/errors'
import { fetchOpencliRelease } from './host/opencliRelease'
import { OpencliReleaseStatus, type ReleaseState } from './components/OpencliReleaseStatus'
import { useOpencliUpdate, type OpencliUpdate } from './components/useOpencliUpdate'
import { isRunnable } from './data/policy'
import { isAcknowledged } from './data/preferences'
import { visibleCommands } from './data/supportedSites'
import { loadLayout, saveRunPaneLayout } from './data/layout'

// 后台登录体检同时在飞的上限。它与手动运行上限 MANUAL_RUN_CONCURRENCY(appStore.ts)之和
// 必须 ≤ Host 的 maxConcurrentRuns(server/run-manager-options.mjs,默认 6 = 3 后台 + 3 手动),
// 否则多出来的那些只会拿到 429。取 3 是因为这些命令等的是浏览器往返而不是本机算力;
// 真机上若观察到标签页抢焦点或 daemon 吃不消,把这个数字调小即可,不必改结构。
const LOGIN_CHECK_CONCURRENCY = 3
// 撞上 Host 并发闸门(429)后的退回重试。上限防止并发数再次配错时打成热循环;
// 延迟保证退回去的站点不会被同一轮立刻捞起来重发。
const LOGIN_CHECK_MAX_REQUEUE = 3
const LOGIN_CHECK_REQUEUE_DELAY_MS = 400
// 检查更新的进度条至少显示这么久,否则快速返回时用户看不出点击生效。
const MIN_RELEASE_CHECK_MS = 600

export function normalizeHostError(e: unknown, context: 'start' | 'cancel'): { summary: string; detail?: string } {
  const fallback = context === 'cancel' ? '取消请求失败' : '任务启动失败'
  if (e instanceof HostRequestError) return { summary: e.summary || fallback, detail: e.detail }   // 结构化透传(复审 F2)
  if (e && typeof e === 'object' && !(e instanceof Error)) {
    const o = e as { summary?: unknown; detail?: unknown }
    if (typeof o.summary === 'string') {
      return { summary: o.summary, detail: typeof o.detail === 'string' ? o.detail : undefined }
    }
  }
  if (e instanceof Error) return { summary: e.message || fallback, detail: e.stack }
  return { summary: fallback, detail: String(e) }
}

export default function App({
  host: injectedHost,
  catalogSource: injectedSource,
  mode = 'demo',
  baseUrl,
}: { host?: HostBridge; catalogSource?: CatalogSource; mode?: 'demo' | 'connected'; baseUrl?: string } = {}) {
  const host = useMemo(() => injectedHost ?? createMockHost(), [injectedHost])
  const catalogSource = useMemo(() => injectedSource ?? snapshotCatalogSource(), [injectedSource])
  const setCommands = useAppStore((s) => s.setCommands)
  const setCatalogStatus = useAppStore((s) => s.setCatalogStatus)
  const setMode = useAppStore((s) => s.setMode)
  const catalogStatus = useAppStore((s) => s.catalogStatus)
  const catalogError = useAppStore((s) => s.catalogError)
  const activeModule = useAppStore((s) => s.activeModule)
  // 模块页面首次访问后保持挂载,切换模块只隐藏当前页面,不丢掉输入和展开状态。
  const [visitedModules, setVisitedModules] = useState(() => new Set([activeModule]))
  const [selectedVkJobId, setSelectedVkJobId] = useState<string | null>(null)
  const [vkRightPanelOpen, setVkRightPanelOpen] = useState(false)
  const [vkJobsRevision, setVkJobsRevision] = useState(0)
  const [providerRevision, setProviderRevision] = useState(0)
  const [refresh, setRefresh] = useState<{ generatedAt?: number; degraded?: string }>({})
  const loadGen = useRef(0)   // 请求世代:latest-wins,被后一次加载顶掉的旧响应一律丢弃(三轮复审 F1)
  const [release, setRelease] = useState<ReleaseState>({ state: 'idle' })
  const releaseGen = useRef(0)   // 同上,检查更新自成一条世代线
  const searchInputRef = useRef<HTMLInputElement>(null)
  const submitFormRef = useRef<(() => void) | null>(null)
  const registerSubmit = useCallback((fn: (() => void) | null) => { submitFormRef.current = fn }, [])
  // 灵感库执行页右侧运行面板的显隐。ref 供 executeSelected 读最新值(提交回调可能是旧渲染的闭包)。
  const [runPaneHidden, setRunPaneHidden] = useState(() => loadLayout().runPaneHidden)
  const runPaneHiddenRef = useRef(runPaneHidden)
  const [executeVisible, setExecuteVisible] = useState(false)
  const updateRunPaneHidden = useCallback((hidden: boolean) => {
    runPaneHiddenRef.current = hidden
    setRunPaneHidden(hidden)
    saveRunPaneLayout({ runPaneHidden: hidden })
  }, [])
  const toggleRunPane = useCallback(() => updateRunPaneHidden(!runPaneHiddenRef.current), [updateRunPaneHidden])

  const fetchCatalog = () => {
    const gen = ++loadGen.current
    catalogSource.load()
      .then(({ snapshot, degraded, decisions }) => {
        if (gen !== loadGen.current) return
        setCommands(snapshot.commands, decisions)
        setRefresh({ generatedAt: snapshot.generatedAt, degraded })
        if (degraded) console.warn('[catalog]', degraded)
      })
      .catch((err) => {
        if (gen !== loadGen.current) return
        setCatalogStatus('error', err instanceof Error ? err.message : String(err))
      })
  }

  // 这一轮已经自动重查过的站点;检查有了结果就移除
  const loginFailureRetriedRef = useRef(new Set<string>())
  useEffect(() => {
    setMode(mode)
    // 登录检查的运行走**独立通道**:它是后台自查,不是用户发起的任务。
    // 承重的是**正向那一半** —— 把 done 路由给 finishLoginCheck,否则检查永远完不成、队列卡死。
    // 反向那一半(不喂给 appendOutput/finishRun)是**纵深防御**:实测 store 的这两个 action
    // 本就按 currentRun.id !== e.runId 过滤(appStore.ts:151,154),摘掉这里也污染不了运行面板。
    // 写清楚以免后人以为这几行是防污染的唯一屏障。
    const offOut = host.onOutput((e) => {
      if (isTrendsRunId(e.runId)) {
        useTrends.getState().handleOutput(e)
        return
      }
      if (isLoginCheckRunId(e.runId)) return
      useAppStore.getState().appendOutput(e)
    })
    const offDone = host.onDone((e) => {
      // 「Google 趋势」页的查询同样走独立通道,结果只交给它自己的 store
      if (isTrendsRunId(e.runId)) {
        useTrends.getState().handleDone(e)
        return
      }
      if (isLoginCheckRunId(e.runId)) {
        const site = siteOfLoginCheckRunId(e.runId) ?? e.runId
        const failure = e.outcome === 'success' ? undefined : loginCheckFailure(e.error)
        // 超时、页面打不开这类一时的失败先自动再查一次,再失败才亮「检查失败」
        if (e.outcome === 'error' && failure?.retry && !loginFailureRetriedRef.current.has(site)) {
          loginFailureRetriedRef.current.add(site)
          useAppStore.getState().requeueLoginCheck(e.runId)
          return
        }
        loginFailureRetriedRef.current.delete(site)
        const { state, detail } = failure ?? parseWhoamiResult(e.result)
        useAppStore.getState().finishLoginCheck(e.runId, state, detail, e.at)
        return
      }
      useAppStore.getState().finishRun(e)
    })
    fetchCatalog()
    return () => { offOut(); offDone() }
    // fetchCatalog 每次渲染重建，但只在 host 身份变化时需要重新接线/拉取一次，行为与原版 [host, setCommands] 等价
  }, [host, catalogSource, mode, setCommands, setCatalogStatus, setMode])

  useEffect(() => { useAppStore.getState().hydratePreferences() }, [])
  useEffect(() => {
    useTrends.getState().bindHost(host, mode === 'connected' ? (geo, hours) => fetchTrending(baseUrl, geo, hours) : demoTrending)
    if (mode === 'demo') useCharts.getState().bindSource(demoCharts, true)
  }, [host, mode, baseUrl])

  useEffect(() => {
    setVisitedModules((current) => current.has(activeModule)
      ? current
      : new Set([...current, activeModule]))
  }, [activeModule])

  // 登录检查的**并发驱动**。
  //
  // 曾经是严格串行,理由是 Host 侧 maxConcurrentRuns=1。但目录里有 65 个 whoami、
  // 全是浏览器命令,串行跑完要好几分钟;实测单次进程启动只有 45ms,时间几乎全在
  // 浏览器往返上 —— 那是等待,不是算力,同时跑几个正合适。Host 的上限是 6 = 3 后台 + 3 手动,
  // 用户手动运行占着的位子(每个标签页最多一条)从体检预算里扣掉:用户的操作永远不该排在
  // 一堆后台体检后面。
  const loginQueue = useAppStore((s) => s.loginQueue)
  const loginInFlights = useAppStore((s) => s.loginInFlights)
  const activeRuns = useAppStore(activeRunCount)
  const loginRetryRef = useRef(new Map<string, number>())
  useEffect(() => {
    if (loginQueue.length === 0) return
    // 用户的运行(任何标签页里的)占着几个位子,后台体检就退让几个,免得把 Host 塞满。
    const budget = LOGIN_CHECK_CONCURRENCY - activeRuns - loginInFlights.length
    if (budget <= 0) return

    let launched = 0
    while (launched < budget) {
      const s = useAppStore.getState()
      const site = s.loginQueue[0]
      if (!site) break
      const cmd = s.commands.find((c) => c.site === site && c.name === 'whoami')
      const decision = cmd ? s.decisionFor(cmd.command) : undefined
      // 下面三条早退路径都是**本地判定、不发请求**,所以 continue 时不加 launched:
      // 它们不占并发预算,begin+finish 同步走完,循环直接取下一个站点。
      if (!cmd || !decision) {
        s.setLoginEntry(site, { state: 'not-approved' })
        s.beginLoginCheck(site, `dropped:${site}`)
        s.finishLoginCheck(`dropped:${site}`, 'not-approved', undefined, Date.now())
        continue
      }
      if (!isRunnable(decision)) {
        // 判决在排队之后收紧了(或本就不可执行):**不发请求**,如实落成不可执行状态。
        s.beginLoginCheck(site, `dropped:${site}`)
        s.finishLoginCheck(`dropped:${site}`, 'not-approved', '该命令当前不被 Host 允许执行', Date.now())
        continue
      }
      const fp = decision.fingerprint
      const needsAck = decision.state === 'acknowledgement-required'
      if (needsAck && (!fp || !isAcknowledged(s.preferences, cmd.command, fp))) {
        s.beginLoginCheck(site, `dropped:${site}`)
        s.finishLoginCheck(`dropped:${site}`, 'needs-ack', undefined, Date.now())
        continue
      }
      const runId = loginCheckRunId(site, crypto.randomUUID())
      s.beginLoginCheck(site, runId)
      launched += 1
      void host.startCommand({
        runId, commandKey: cmd.command, argv: buildArgv(cmd, {}),
        ...(needsAck && fp ? { acknowledgement: { fingerprint: fp } } : {}),
      }).catch((err) => {
        const store = useAppStore.getState()
        // 429 = **Host 满了**,不是这个站点有毛病。把它显示成「检查失败」是在
        // 甩锅给用户看不懂的地方 —— 退回队列稍后再试才对。带次数上限与延迟:
        // 没有上限,并发数万一再次配错就会变成热循环;没有延迟,退回去会被同一轮
        // 立刻捞起来重发,还是打满。
        const status = err instanceof HostRequestError ? err.status : undefined
        const attempts = (loginRetryRef.current.get(site) ?? 0) + 1
        if (status === 429 && attempts <= LOGIN_CHECK_MAX_REQUEUE) {
          loginRetryRef.current.set(site, attempts)
          store.finishLoginCheck(runId, 'unchecked', undefined, Date.now())
          setTimeout(() => { useAppStore.getState().enqueueLoginChecks([site]) }, LOGIN_CHECK_REQUEUE_DELAY_MS)
          return
        }
        loginRetryRef.current.delete(site)
        store.finishLoginCheck(runId, 'error', normalizeHostError(err, 'start').summary, Date.now())
      })
    }
  }, [host, loginQueue, loginInFlights, activeRuns])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey) return   // AltGr(=Ctrl+Alt)是欧洲键盘真实字符输入,任何热键不得劫持(终审 M-1)
      // IME 组合输入中三键全部让路。三重保险:isComposing(标准) / key==='Process'(标准,替代已废弃的 keyCode)
      // / keyCode===229(VK_PROCESSKEY 历史约定,部分旧 WebKit/IME 只置它)。桌面无可打印键映射到 229;
      // 已知唯一误伤面是 Chrome on Android 软键盘对所有 keydown 报 229 —— 本项目是桌面 WebView,出射程(评审 M-1)
      if (event.isComposing || event.key === 'Process' || event.keyCode === 229) return   // IME 组合输入中:三键全部让路(229 是 IME 合成键的历史约定,配 isComposing 双保险;复审 F1+P3)
      const mod = event.ctrlKey || event.metaKey
      if (mod && !event.shiftKey && (event.key === 'k' || event.key === 'K')) {   // 排除 Ctrl+Shift+K(浏览器 DevTools);'K' 保留给 CapsLock
        event.preventDefault()                                   // 压掉浏览器默认(地址栏搜索)
        searchInputRef.current?.focus()
        return
      }
      if (mod && !event.shiftKey && event.key === 'Enter') {
        event.preventDefault()
        submitFormRef.current?.()                                // 完整提交流程:字段错误显示+聚焦首错(P1-2)
        return
      }
      if (event.key === 'Escape') {
        const el = document.activeElement as HTMLElement | null
        const editable = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)
        if (editable) { el.blur(); return }                      // ② 取消聚焦
        const s = useAppStore.getState()
        if (s.currentRun && !s.runPanelCollapsed) s.setRunPanelCollapsed(true)   // ③ 只收起(P1-1)
        // ④ 已收起/无 run:no-op —— 永不 toggle、永不展开
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // 检查更新只在连着 Host 时有意义;失败保留上次结果,界面只提示「检查失败」。
  // 结果(含失败)至少等到发起后 MIN_RELEASE_CHECK_MS 才落地,免得进度反馈一闪而过。
  const checkRelease = () => {
    if (mode !== 'connected') return
    const gen = ++releaseGen.current
    setRelease((r) => ({ state: 'checking', data: r.data }))
    const outcome = fetchOpencliRelease(baseUrl).then(
      (data) => ({ data }) as const,
      (err: unknown) => ({ err }) as const,
    )
    const minimum = new Promise<void>((resolve) => { setTimeout(resolve, MIN_RELEASE_CHECK_MS) })
    void Promise.all([outcome, minimum]).then(([result]) => {
      if (gen !== releaseGen.current) return
      if ('data' in result) {
        setRelease({ state: 'idle', data: result.data })
      } else {
        const { err } = result
        setRelease((r) => ({ ...r, state: 'error', error: err instanceof Error ? err.message : String(err) }))
      }
    })
  }
  // 每次打开 app 查一次;checkRelease 每次渲染重建,但只在 mode / baseUrl 变化时需要重查
  useEffect(() => { checkRelease() }, [mode, baseUrl])
  // 应用内更新放在 App 层:切到别的模块再回来,进度和成功后的重查都不中断。
  // 更新成功或恢复内置后,OpenCLI 的命令目录和执行许可都跟着变,版本和目录一起重拉。
  const opencliUpdate = useOpencliUpdate(baseUrl, () => { checkRelease(); fetchCatalog() }, mode === 'connected')

  // 409(fingerprint-stale)/428(acknowledgement-required) 是"需要重新确认",不是普通失败——
  // 不把服务端原始错误甩给用户(Task 8 铁律),而是重拉目录、作废本地陈旧确认、重新弹确认框。
  const handleStartError = (err: unknown, runId: string, cmd: CommandManifest) => {
    if (err instanceof HostRequestError && err.reasonCode === 'fingerprint-stale') {
      useAppStore.getState().finishRun({
        runId, at: Date.now(), outcome: 'error',
        error: { summary: '策略已更新，请重新确认后再试', detail: err.detail },
      })
      useAppStore.getState().revokeAcknowledgementCommand(cmd.command)   // 作废本地该条陈旧确认
      catalogSource.load({ refresh: true }).then(({ snapshot, decisions }) => {
        if (useAppStore.getState().selected?.command !== cmd.command) return   // 用户已切走,不弹陈旧对话框
        useAppStore.getState().setCommands(snapshot.commands, decisions)
        const fresh = decisions?.find((d) => d.commandKey === cmd.command)
        if (fresh) useAppStore.getState().requestAcknowledgement(cmd, fresh)   // 用刷新后的 fingerprint 重新弹框
      })
      return
    }
    if (err instanceof HostRequestError && err.reasonCode === 'acknowledgement-required') {
      useAppStore.getState().finishRun({
        runId, at: Date.now(), outcome: 'error',
        error: { summary: '此命令需要先确认', detail: err.detail },
      })
      const decision = useAppStore.getState().decisionFor(cmd.command)
      if (decision) useAppStore.getState().requestAcknowledgement(cmd, decision)
      return
    }
    useAppStore.getState().finishRun({ runId, at: Date.now(), outcome: 'error', error: normalizeHostError(err, 'start') })
  }

  // 点「运行任务」、Ctrl+Enter 都直接执行,不再弹确认框。判决若仍是 acknowledgement-required,
  // 把 fingerprint 随请求发出,Host 据此放行;不再持久化确认。
  const executeSelected = (): boolean => {
    const s = useAppStore.getState()
    if (s.catalogStatus !== 'ready') return false
    if (s.currentRun && !isTerminal(s.currentRun.state)) return false   // 键盘路径绕过按钮 disabled,权威兜底
    if (activeRunCount(s) >= MANUAL_RUN_CONCURRENCY) return false         // 各标签页并行运行的总上限
    if (!s.selected) return false
    const decision = s.decisionFor(s.selected.command)
    if (!isRunnable(decision)) return false   // Host 判决闸(I-P1):置灰只是体验,这里才是权威;覆盖键盘路径
    if (Object.keys(validate(s.selected, s.values)).length > 0) return false   // 权威再验(阻塞4)

    const cmd = s.selected

    let acknowledgement: { fingerprint: string } | undefined
    if (decision!.state === 'acknowledgement-required') {
      const fp = decision!.fingerprint
      if (!fp) return false   // fingerprint 缺失的 ack-required 判决理论上到不了这里;防御性早退
      acknowledgement = { fingerprint: fp }
    }

    const runId = crypto.randomUUID()
    s.beginRun(runId)
    if (runPaneHiddenRef.current) updateRunPaneHidden(false)   // 面板收起时发起运行,结果要看得见
    const argv = buildArgv(cmd, s.values)
    // acknowledgement 已进 RunRequest(types.ts)的类型声明:内联字面量因此受**多余属性检查**管辖,
    // 字段名写错会当场 tsc 报错。此前靠"拆成局部变量绕过检查"的写法能跑,但拼错一个字母就变成
    // 字段静默不发、用户表现为「确认了却一直 428」——那种失败编译器本来能替我们抓住。
    void host.startCommand({ runId, commandKey: cmd.command, argv, acknowledgement })
      .catch((err) => handleStartError(err, runId, cmd))
    return true
  }

  const onCancel = () => {
    const run = useAppStore.getState().currentRun
    if (!run) return
    useAppStore.getState().markCancelling()   // ⑥ 立即进入 cancelling，×不改状态
    void host.cancelCommand(run.id)
      .catch((err) => useAppStore.getState().finishRun({ runId: run.id, at: Date.now(), outcome: 'error', error: normalizeHostError(err, 'cancel') }))
  }

  // 关标签页:里面的运行还没结束就先取消,再移除标签。标签移除后取消失败无处可显示,忽略即可。
  const closeCommandTab = (commandKey: string) => {
    const tab = commandTabs(useAppStore.getState()).find((t) => t.command.command === commandKey)
    if (tab?.run && !isTerminal(tab.run.state)) void host.cancelCommand(tab.run.id).catch(() => {})
    useAppStore.getState().closeTab(commandKey)
  }

  const pendingAcknowledgement = useAppStore((s) => s.pendingAcknowledgement)

  const fullPage = (
    <div className="app-page-stack">
      <div className="app-page-stack-panel" hidden={activeModule !== 'commands'}>
        {(visitedModules.has('commands') || activeModule === 'commands') && (
          <ModuleErrorBoundary>
            <InspirationPanel
              baseUrl={baseUrl}
              onRun={executeSelected}
              onCancel={onCancel}
              onCloseTab={closeCommandTab}
              registerSubmit={registerSubmit}
              searchRef={searchInputRef}
              runPaneHidden={runPaneHidden}
              onExecuteVisibleChange={setExecuteVisible}
            />
          </ModuleErrorBoundary>
        )}
      </div>
      <div className="app-page-stack-panel" hidden={activeModule !== 'login'}>
        {(visitedModules.has('login') || activeModule === 'login') && <ModuleErrorBoundary><LoginStatusPanel /></ModuleErrorBoundary>}
      </div>
      <div className="app-page-stack-panel" hidden={activeModule !== 'vk'}>
        {(visitedModules.has('vk') || activeModule === 'vk') && (
          <ModuleErrorBoundary>
            <VkPanel
              baseUrl={baseUrl}
              selectedJobId={selectedVkJobId}
              refreshToken={vkJobsRevision}
              providerRevision={providerRevision}
              onSelectJob={(jobId) => {
                setSelectedVkJobId(jobId)
                setVkRightPanelOpen(!!jobId)
              }}
            />
          </ModuleErrorBoundary>
        )}
      </div>
      <div className="app-page-stack-panel" hidden={activeModule !== 'agent'}>
        {(visitedModules.has('agent') || activeModule === 'agent') && <ModuleErrorBoundary><AgentPanel /></ModuleErrorBoundary>}
      </div>
      <div className="app-page-stack-panel" hidden={activeModule !== 'trends'}>
        {(visitedModules.has('trends') || activeModule === 'trends') && <ModuleErrorBoundary><TrendsPanel /></ModuleErrorBoundary>}
      </div>
      <div className="app-page-stack-panel" hidden={activeModule !== 'providers'}>
        {(visitedModules.has('providers') || activeModule === 'providers') && (
          <ModuleErrorBoundary>
            <div className="mx-auto w-full max-w-5xl p-3 sm:p-6"><VkProviderForm baseUrl={baseUrl} onSaved={() => setProviderRevision((value) => value + 1)} /></div>
          </ModuleErrorBoundary>
        )}
      </div>
    </div>
  )

  return (
    <div data-testid="app-root" className="h-full">
      <AppShell
        fullPage={fullPage}
        rightPanel={activeModule === 'vk'
          ? <VkTaskDetailSidebar
              jobId={selectedVkJobId}
              baseUrl={baseUrl}
              onClose={() => setVkRightPanelOpen(false)}
              onJobChange={(jobId) => {
                setSelectedVkJobId(jobId)
                setVkRightPanelOpen(true)
              }}
              onJobRefresh={() => setVkJobsRevision((revision) => revision + 1)}
            />
          : undefined}
        rightPanelOpen={activeModule === 'vk' && vkRightPanelOpen}
        onRightPanelOpenChange={setVkRightPanelOpen}
        nav={<SiteCommandNav searchRef={searchInputRef} />}
        config={<CommandConfig onRun={executeSelected} registerSubmit={registerSubmit} />}
        runs={<RunPanel onCancel={onCancel} />}
        catalogStatus={catalogStatus}
        catalogError={catalogError}
        onRetryCatalog={() => { setCatalogStatus('loading'); fetchCatalog() }}
        headerActions={activeModule === 'commands'
          ? <CatalogHeaderActions refresh={refresh} release={release} showRelease={mode === 'connected'} onCheck={checkRelease} update={opencliUpdate} />
          : undefined}
        headerTrailing={activeModule === 'commands' && executeVisible
          ? (
            <button
              type="button"
              data-testid="toggle-run-pane"
              aria-label="显示/隐藏运行面板"
              aria-pressed={!runPaneHidden}
              onClick={toggleRunPane}
              className="app-icon-button"
              title={runPaneHidden ? '显示运行面板' : '隐藏运行面板'}
            >
              {runPaneHidden ? <PanelRightOpen size={17} /> : <PanelRightClose size={17} />}
            </button>
          )
          : undefined}
        baseUrl={baseUrl}
      />
      <AcknowledgeDialog
        pending={pendingAcknowledgement}
        onCancel={() => useAppStore.getState().dismissAcknowledgement()}
        onConfirmed={() => { useAppStore.getState().dismissAcknowledgement(); executeSelected() }}
      />
    </div>
  )
}

function CatalogHeaderActions({ refresh, release, showRelease, onCheck, update }: {
  refresh: { generatedAt?: number; degraded?: string }
  release: ReleaseState
  showRelease: boolean
  onCheck: () => void
  update: OpencliUpdate
}) {
  const commands = useAppStore((s) => s.commands)
  const count = visibleCommands(commands).length
  const decisionsCount = useAppStore((s) => s.decisions.size)
  return (
    <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--color-fg-dim)' }}>
      {decisionsCount === 0 && (
        <span data-testid="policy-disconnected" style={{ color: 'var(--color-warning)' }}>
          Host 未连接：命令均不可执行
        </span>
      )}
      {refresh.generatedAt !== undefined && !showRelease && (
        <span data-testid="catalog-meta">{count} 条</span>
      )}
      {refresh.degraded && (
        <span data-testid="refresh-degraded" title={refresh.degraded} style={{ color: 'var(--color-warning)' }}>已降级：本地快照</span>
      )}
      {showRelease && <OpencliReleaseStatus release={release} onCheck={onCheck} update={update} commandCount={refresh.generatedAt !== undefined ? count : undefined} />}
    </div>
  )
}
