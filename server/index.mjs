import { dirname, resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { createHostServer } from './host-server.mjs'
import { resolveOpenCliEntry, resolveManifestPath } from './opencli-entry.mjs'
import { createOpencliRuntime } from './opencli-runtime.mjs'
import { applyOpencliOverrides } from './opencli-overrides.mjs'
import { loadExecutionPolicy } from './policy.mjs'
import { createCatalogService } from './catalog-service.mjs'
import { VkSidecarManager } from './vk-sidecar.mjs'
import { createVkJobShadow } from './vk-job-shadow.mjs'
import { VkRuntimeManager } from './vk-runtime.mjs'
import { resolveRunManagerOptions } from './run-manager-options.mjs'
import { systemProxyEnv } from './system-proxy.mjs'
import { createAgentHistoryStore } from './agent-history-store.mjs'
import { createInspirationStore } from './inspiration-store.mjs'
import { createXhsAccountMemory } from './xhs-account.mjs'

// Node >= 20:与 @jackwener/opencli 的 engines 持平(能跑 opencli 的机器就能跑 Host)。
// 注:20 已 EOL,是"最低可运行"而非推荐;推荐当前 LTS(22/24)。
const nodeMajor = Number.parseInt(process.versions.node.split('.')[0] ?? '0', 10)
if (nodeMajor < 20) {
  console.error(`[opencli-host] Node >= 20 required; got ${process.versions.node}`)
  process.exit(1)
}

const projectRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
// OPENCLI_HOST_CATALOG_PATH 是测试注入点(供 readiness.test.mjs 制造协议内失败);默认行为不变。
const catalogPath = process.env.OPENCLI_HOST_CATALOG_PATH ?? resolve(projectRoot, 'public/catalog.snapshot.json')
const host = process.env.OPENCLI_HOST_ADDRESS ?? '127.0.0.1'
const port = Number.parseInt(process.env.OPENCLI_HOST_PORT ?? '43117', 10)
const allowedOrigins = (process.env.OPENCLI_HOST_ALLOWED_ORIGINS
  ?? 'http://127.0.0.1:5173,http://localhost:5173')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean)

// 机器可读启动判定(供 Tauri supervisor 消费):
// 协议内失败是 Host 自知的合法响应形态,与"进程异常/非法 JSON"是不同分支——这里只负责把它说清楚。
function failReady(summary, detail) {
  const line = `${JSON.stringify({ opencliHostReady: false, error: { summary, detail } })}\n`
  // process.exit() 会丢掉 stdout 里尚未排空的部分(管道写并非在所有平台都同步)。判定行是
  // supervisor 唯一的结构化线索:丢了它,"协议内失败"会被误判成 process-failed —— 两者给用户的
  // 文案与排障方向完全不同。故等写入回调再退;另挂一个 unref 的兜底定时器,免得"永远排不空"
  // 把进程挂死 —— 挂死会退化成 readiness-timeout,比丢判定行更糟。
  process.exitCode = 1
  process.stdout.write(line, () => process.exit(1))
  setTimeout(() => process.exit(1), 500).unref()
}

// app 在启动成功前一直是 null:父进程可能死在它建成之前,shutdown 必须能应付那一刻。
let app = null
let closing = false
async function shutdown() {
  if (closing) return
  closing = true
  await app?.close()
}

// 父进程存活通道(spec §5 通道 2):Tauri 保留本进程 stdin 的写端且**从不写入**;
// 父进程一旦消亡(含崩溃/被强杀),写端关闭 → 这里收到 EOF → 自行优雅退出。
// 这条不依赖 Job Object,正是用来覆盖 Job 分配失败的场景。
// 开关默认关闭:不设 OPENCLI_HOST_PARENT_WATCH 时一切行为与今天完全一致(npm run dev:server 不受影响)。
//
// 注册点在**一切初始化之前**(评审 P1)。诚实交代:今天 listen 之前的启动路径恰好全是同步的,
// 而同步块本就不可能被 EOF 事件抢占 —— 所以这次上移对当前代码是行为等价的,不为它编造行为测试。
// 上移的理由是**拆掉这份偶然依赖**:哪天目录加载改成异步(比如去读远端 manifest),
// "通道 2 从进程第一刻起就成立"这条不变式不该跟着悄无声息地破掉。
// 它仍然在打印判定行之前:判定行要如实上报 parentWatch,supervisor 靠这个字段决定通道 2 到底有没有。
let parentWatch = false
if (process.env.OPENCLI_HOST_PARENT_WATCH === '1') {
  let parentGone = false
  const exitOnParentGone = () => {
    // end 与 close 都会来;只认第一次,避免 shutdown 未完成就被第二次调用抢跑 process.exit。
    if (parentGone) return
    parentGone = true
    void shutdown().finally(() => process.exit(0))
  }
  process.stdin.resume()
  process.stdin.on('end', exitOnParentGone)
  process.stdin.on('close', exitOnParentGone)
  parentWatch = true
}

try {
  const policy = loadExecutionPolicy(catalogPath)
  const initialSnapshot = JSON.parse(readFileSync(catalogPath, 'utf8').replace(/^\uFEFF/, ''))
  // 数据根:装机版是爪爪数据目录(OPENCLI_HOST_VK_HOME);开发直连没有这个变量时落在系统临时目录下的固定位置。
  const vkHome = process.env.OPENCLI_HOST_VK_HOME
  // 生效的 OpenCLI 可以被应用内更新换掉,所以入口一律传 getter,每次起子进程时现取。
  const opencliRuntime = createOpencliRuntime({
    bundledEntry: resolveOpenCliEntry(),
    dataRoot: vkHome ?? resolve(tmpdir(), 'pussycat-dev-opencli'),
  })
  const opencliEntry = () => opencliRuntime.entry()
  const catalogService = createCatalogService({
    opencliEntry,
    resolveManifest: () => resolveManifestPath(opencliRuntime.entry()),
    initialSnapshot,
  })
  // 打包快照是内置版本的目录;启动时生效的是更新装下的版本,就在后台按它的目录重算策略。
  if (opencliRuntime.active()) {
    // 更新装下的版本套的是当时那版爪爪的原生命令;爪爪升级后先按本版重套一次(幂等),新增的原生命令才进目录。
    try {
      applyOpencliOverrides({
        packageRoot: resolve(dirname(opencliRuntime.entry()), '..', '..'),
        sourceDir: resolve(projectRoot, 'opencli-overrides'),
      })
    } catch (error) {
      console.warn(`[opencli-host] re-applying native commands to OpenCLI ${opencliRuntime.version()} failed: ${error instanceof Error ? error.message : error}`)
    }
    catalogService.refresh().catch((error) => {
      console.warn(`[opencli-host] catalog refresh for OpenCLI ${opencliRuntime.version()} failed: ${error instanceof Error ? error.message : error}`)
    })
  }
  // video-knowledge sidecar(vk-shell-v1 契约):未配置时照常启动,/vk/v1/*
  // 返回类型化诊断;配置后首个请求按需拉起。v2 阶段3:HOME 指数据根,
  // python 优先 env、否则 spawn 时读 active.json(装完免重启)。
  const vkRuntime = new VkRuntimeManager({
    home: vkHome,
    bundleDir: process.env.OPENCLI_HOST_VK_BUNDLE_DIR,
  })
  const vkSidecar = new VkSidecarManager({
    // 开发直连的显式 override 保持最高优先级；打包版 Rust 会先清除此环境变量。
    pythonPath: process.env.OPENCLI_HOST_VK_PYTHON,
    homeDir: vkHome,
    runtimeResolver: () => vkRuntime.activeRuntime(),
    rootDir: process.env.OPENCLI_HOST_VK_ROOT
      ?? (vkHome ? resolve(vkHome, 'data') : undefined),
    configDir: process.env.OPENCLI_HOST_VK_CONFIG_DIR
      ?? (vkHome ? resolve(vkHome, 'config') : undefined),
    baseEnv: {
      ...process.env,
      VK_OPENCLI_BROWSER_BRIDGE: '1',
      VK_OPENCLI_NODE_PATH: process.execPath,
      // getter:sidecar 每次 spawn 展开 baseEnv 时现取,更新 OpenCLI 后重新拉起的引擎拿到新入口。
      get VK_OPENCLI_ENTRY() { return opencliRuntime.entry() },
    },
  })
  const vkStateDir = process.env.OPENCLI_HOST_VK_STATE_DIR
    ?? (vkHome ? resolve(vkHome, 'node-state') : undefined)
  const vkJobShadow = createVkJobShadow({
    stateFile: vkStateDir ? resolve(vkStateDir, 'vk-job-shadow.json') : undefined,
  })
  // 「登录信息」里小红书账号所在地区:装机版记在 <爪爪数据目录>/node-state/xhs-account.json,重启后照样按它选账号
  const xhsAccount = createXhsAccountMemory({
    file: vkStateDir ? resolve(vkStateDir, 'xhs-account.json') : undefined,
  })
  // 灵感库文件:装机版是 <爪爪数据目录>/inspiration/library.json(数据目录即 OPENCLI_HOST_VK_HOME);
  // 开发直连没有这个变量时落在系统临时目录下的固定位置,开发版也能存。
  const inspirationStore = createInspirationStore({
    dir: resolve(vkHome ?? resolve(tmpdir(), 'pussycat-dev-inspiration'), 'inspiration'),
  })
  // 爪爪对话记录:装机版是 <爪爪数据目录>/agent/history.json;开发直连时落在系统临时目录下的固定位置。
  const agentHistoryStore = createAgentHistoryStore({
    dir: resolve(vkHome ?? resolve(tmpdir(), 'pussycat-dev-agent'), 'agent'),
  })
  app = createHostServer({
    opencliEntry,
    opencliRuntime,
    policy,
    catalogService,
    allowedOrigins,
    vkSidecar,
    vkJobShadow,
    vkRuntime,
    inspirationStore,
    agentHistoryStore,
    xhsAccount,
    proxyEnv: () => systemProxyEnv(),
    runManagerOptions: resolveRunManagerOptions(process.env),
  })

  const address = await app.listen({ host, port })

  process.once('SIGINT', () => { void shutdown().finally(() => process.exit(0)) })
  process.once('SIGTERM', () => { void shutdown().finally(() => process.exit(0)) })

  // listen 成功后第一时间打印判定行,先于任何人读日志——消费方(Tauri supervisor)只认含 opencliHostReady 的行。
  const actualPort = typeof address === 'object' && address ? address.port : port
  process.stdout.write(`${JSON.stringify({
    opencliHostReady: true,
    port: actualPort,
    pid: process.pid,
    opencliVersion: opencliRuntime.version(),
    policyCommands: policy.allowedCommands.size,
    // 通道 2 的**事实**(监听已注册),不是"我们设过环境变量"的意图。
    // dist-host/ 是 gitignore 的构建产物,版本会漂移——supervisor 不能拿自己设的环境变量当证据。
    parentWatch,
  })}\n`)

  const printableAddress = typeof address === 'object' && address ? `${address.address}:${address.port}` : `${host}:${port}`
  console.log(`[opencli-host] listening on http://${printableAddress}`)
  console.log(`[opencli-host] OpenCLI ${opencliRuntime.version()}: ${opencliRuntime.entry()}`)
  console.log(`[opencli-host] policy: ${policy.description} (${policy.allowedCommands.size} commands)`)
  console.log(`[opencli-host] parent-watch(stdin EOF): ${parentWatch ? 'on' : 'off'}`)
} catch (error) {
  failReady(
    error instanceof Error ? error.message : 'Host failed to start',
    error instanceof Error ? (error.stack ?? error.message) : String(error),
  )
}
