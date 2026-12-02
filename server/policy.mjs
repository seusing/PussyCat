import { readFileSync } from 'node:fs'
import { isCompleteRecord } from './policy-types.mjs'
import {
  BROWSER_ACCOUNT_SWITCH, BROWSER_COOKIE_READ_PILOT, BROWSER_DOT_CHAT, BROWSER_LOCAL_SAVE, BROWSER_SITE_WRITE,
  REVIEWED_RECORDS, reviewBaselineVersion,
} from './policy-metadata.mjs'
import { POLICY_SCHEMA_VERSION, decisionFingerprint, reviewCarryHash, reviewShapeHash } from './policy-fingerprint.mjs'

export class RequestPolicyError extends Error {
  constructor(statusCode, message, detail) {
    super(message)
    this.name = 'RequestPolicyError'
    this.statusCode = statusCode
    this.detail = detail
  }
}

/**
 * 显式命令策略覆盖表 —— P1-B 能力模型的**第一行数据**,不是临时补丁。
 *
 * 为什么需要它:派生规则(read + public + browser=false)只看得见 catalog 明确表达的事实,
 * 表达不了「返回体里有什么」。`paperreview/review` 就是反例——它三条件全满足,
 * 但适配器 `clis/paperreview/review.js` 直接把 `token` 放进返回体、并用它拼出 `review_url`;
 * 而 `columns` 里**没有** `token`,所以「表格看不见」不等于「复制结果拿不到」。
 * 输出敏感度无法从 catalog 推断,只能显式裁决。
 *
 * **deny-only、deny 优先**:本表只做减法。不开放显式 `allow`——两种错误的代价不对称:
 * 写错一条 deny 最多让一条命令跑不了,写错一条 allow 会**扩大执行面**。
 * 能力模型成型前不接受后一种风险。
 */
export const COMMAND_POLICY_OVERRIDES = {
  'paperreview/review': {
    decision: 'deny',
    reason: '返回体包含 capability token(review.js 直接返回 token 且 review_url 内嵌它),输出面尚无分类与分发治理',
  },
}

/**
 * 各 tier 的允许集(轴上界)。**「本 tier 不接收」不等于永久排除。**
 *
 * `local-direct` 见 spec §4.1.1;`browser-cookie-read-pilot` 见
 * docs/specs/2026-07-30-browser-cookie-read-pilot-review.md §6.2。后者相对前者有两处
 * **有意放宽**(2026-10-29 起不再要求运行前确认,放宽的内容靠 metadata 如实下发):
 *   · credentialFlow 从 none 放到允许 consume —— 消费浏览器登录态正是该 tier 的存在理由;
 *   · residues 从 [] 放到允许 persistent-session —— 四条 whoami 的 siteSession:'persistent'
 *     是上游 _shared/site-auth.js:59 写死的,绕不过。
 * effects 只有 browser-dot-chat、browser-site-write 放到允许 remote-write,browser-local-save 放到允许 local-file-write,
 * 其余 tier 都必须为 []。
 */
const TIER_ALLOWANCES = {
  'local-direct': {
    authorities: ['public-network', 'explicit-local-input', 'ambient-local-files'],
    exposures: ['public', 'personal'],
    effects: [],
    credentialFlows: ['none'],
    residues: [],
  },
  'browser-cookie-read-pilot': {
    authorities: ['browser-profile', 'public-network'],
    exposures: ['public', 'personal'],
    effects: [],
    credentialFlows: ['none', 'consume'],
    residues: ['persistent-session'],
  },
  // 切换账号:在试点之上只多放 credentialFlow 的 produce / both;effects 仍须为 []。
  'browser-account-switch': {
    authorities: ['browser-profile', 'public-network'],
    exposures: ['personal'],
    effects: [],
    credentialFlows: ['consume', 'produce', 'both'],
    residues: ['persistent-session'],
  },
  // 点点对话:在试点之上只多放 effects 的 remote-write(提问与停止生成都会改动点点那边的会话)。
  'browser-dot-chat': {
    authorities: ['browser-profile', 'public-network'],
    exposures: ['public', 'personal'],
    effects: ['remote-write'],
    credentialFlows: ['consume'],
    residues: ['persistent-session'],
  },
  // 站点写操作:在试点之上多放 effects 的 remote-write、发帖时读用户指定的本地图片(explicit-local-input)、
  // 和下载网络图片时留下的临时文件(temp-file);不放 persistent-session,写命令都不常驻标签。
  'browser-site-write': {
    authorities: ['browser-profile', 'public-network', 'explicit-local-input'],
    exposures: ['public', 'personal'],
    effects: ['remote-write'],
    credentialFlows: ['consume'],
    residues: ['temp-file'],
  },
  // 存到本机:在试点之上多放 effects 的 local-file-write、读用户指定的断点续读文件(explicit-local-input)、
  // 和导出给 yt-dlp 的临时 cookie 文件(temp-file)。不写站点。
  'browser-local-save': {
    authorities: ['browser-profile', 'public-network', 'explicit-local-input'],
    exposures: ['public', 'personal'],
    effects: ['local-file-write'],
    credentialFlows: ['consume'],
    residues: ['temp-file'],
  },
}

function tierOf(command) {
  // 试点成员是**显式 key 集**,不是派生谓词(理由见 policy-metadata.mjs 的 BROWSER_COOKIE_READ_PILOT)。
  // 它先于 local-direct 判定,但二者集合天然不交(试点八条全是 browser===true)。
  if (BROWSER_COOKIE_READ_PILOT.has(command.command)) return 'browser-cookie-read-pilot'
  if (BROWSER_ACCOUNT_SWITCH.has(command.command)) return 'browser-account-switch'
  if (BROWSER_DOT_CHAT.has(command.command)) return 'browser-dot-chat'
  if (BROWSER_SITE_WRITE.has(command.command)) return 'browser-site-write'
  if (BROWSER_LOCAL_SAVE.has(command.command)) return 'browser-local-save'
  if (command.browser === false && command.strategy === 'local') return 'local-direct'
  return null
}

function withinTier(tier, m) {
  const allow = TIER_ALLOWANCES[tier]
  if (!allow) return false
  if (!m.authorities.every((a) => allow.authorities.includes(a))) return false
  if (!allow.exposures.includes(m.exposure)) return false
  if (!m.effects.every((e) => allow.effects.includes(e))) return false
  if (!allow.credentialFlows.includes(m.credentialFlow)) return false
  // 走到这里 residues 必是数组:isCompleteRecord 只放行 `'unknown'` 或 RESIDUES 子集数组,
  // 而 `'unknown'` 已被第 6 步拦掉。原先这里还有一个 `!Array.isArray(m.residues)` 前置判断,
  // 已删 —— 它是**到不了的分支**,留着会让人误以为第 7 步在补防一类第 6 步漏掉的输入。
  if (!m.residues.every((r) => allow.residues.includes(r))) return false
  return true
}

// `records` 是**只给测试用的注入缝**,生产调用不传第二参。
// 为什么必须开这道缝:真实的三条人工记录全部落在 local-direct 允许集**内部**
// (exposure ∈ {public,personal}、effects/residues 皆 []、credentialFlow=none),
// 于是第 6 步的两个 unknown 出口、第 7 步的 tier-threshold 出口(及其内部五个子条件)
// 在真实数据下**一条都走不到**。不开缝的话这几个分支交付即死代码,
// 而且变异②(删 residues 检查)根本无从验证——删了也没有任何用例会红。
// 审定是否仍针对当前命令:同版本要求完整形状一致;换了版本,参数形状(沿用比对哈希)没变就沿用。
function reviewStillHolds(record, command, shape, version, baselineVersion) {
  if (record.reviewedAgainst === shape) return true
  return version !== baselineVersion() && record.reviewedCarry === reviewCarryHash(command)
}

// `baselineVersion` 同样只给测试注入:生产调用取打包快照的版本。
export function buildPolicyDecisions(snapshot, { records = REVIEWED_RECORDS, baselineVersion = reviewBaselineVersion } = {}) {
  const version = snapshot.opencliVersion
  return snapshot.commands.map((command) => {
    const commandKey = command.command
    const base = { commandKey }

    // 1. 显式 deny 优先级最高 [I-P3]
    const denyRule = COMMAND_POLICY_OVERRIDES[commandKey]
    if (denyRule?.decision === 'deny') {
      return { ...base, state: 'denied', decisionSource: 'explicit-deny',
               reasonCode: 'explicit-deny', reason: denyRule.reason }
    }

    const shape = reviewShapeHash(command, version)

    // 3. tier
    const tier = tierOf(command)
    if (!tier) {
      return { ...base, state: 'unknown', decisionSource: 'unclassified', reasonCode: 'no-tier' }
    }

    // 4. 审定记录完整性
    const record = records.get(commandKey)
    if (!isCompleteRecord(record)) {
      return { ...base, state: 'unknown', decisionSource: 'unclassified', reasonCode: 'metadata-missing' }
    }

    // 5. 审定是否针对当前形状
    if (!reviewStillHolds(record, command, shape, version, baselineVersion)) {
      return { ...base, state: 'unknown', decisionSource: 'unclassified', reasonCode: 'review-stale' }
    }

    const m = record.metadata

    // 6. unknown 语义**必须早于**阈值判定——否则 exposure=unknown 会先被判成 denied
    if (m.exposure === 'unknown') {
      return { ...base, state: 'unknown', decisionSource: 'unclassified', reasonCode: 'exposure-unknown' }
    }
    if (m.residues === 'unknown') {
      return { ...base, state: 'unknown', decisionSource: 'unclassified', reasonCode: 'residue-unknown' }
    }

    // 7. tier 阈值(含 residues)
    if (!withinTier(tier, m)) {
      return { ...base, state: 'denied', decisionSource: 'tier-evaluation',
               metadata: m, reasonCode: 'tier-threshold' }
    }

    // matchedDenyRule 在本里程碑**恒为 null**,这是算法结构决定的:命中 deny 的命令在
    // 第 1 步就 return 了,能走到这里的必然没命中任何 deny 规则。参数不是多余——它给的是
    // 「确认因该命令自己的 deny 规则变动而失效」这条语义(对照:用全局 denyRevision 会让
    // 无关命令的 deny 变动作废全部确认)。但**今天没有任何路径能让它非空**,
    // 也就没有任何测试覆盖它非空时的行为。真要用上它,得等覆盖表出现「非 deny 的规则类型」。
    const fingerprint = decisionFingerprint({
      policySchemaVersion: POLICY_SCHEMA_VERSION,
      reviewShapeHash: shape,
      metadata: m,
      matchedDenyRule: null,
    })

    // 8. 通过前 7 步的命令一律 ready。2026-10-29 起不再要求运行前确认(用户决定);
    //    metadata 里的 authorities / exposure / residues 仍如实下发,fingerprint 照常计算。
    //    协议里的 acknowledgement-required 状态(validateStartRequest 的 428/409 分支)保留,只是现行策略不再产生。
    return { ...base, state: 'ready', decisionSource: 'tier-evaluation', metadata: m, fingerprint }
  })
}

/**
 * 试点命令的 argv 约束:**只接受该命令 manifest 声明过的 flag,加 `-f json`。**
 *
 * 为什么只有试点命令有这道闸:`--trace` / `--window` / `--site-session` / `--keep-tab`
 * 是 opencli 的**运行时全局选项**(commanderAdapter.js:49,53-55),不是 manifest args,
 * 因此**不进 reviewShapeHash**(policy-fingerprint.mjs 只投影 command.args)。而八条审定记录里
 * `effects: []` 与 `residues: []` 的成立恰恰以「不追加这些选项」为前提:
 *   · `--trace on` → observation/artifact.js:57 真的 writeFileSync 落盘 → local-file-write + temp-file;
 *   · `--site-session persistent` → execution.js:551 让**用户值优先**,四条 ephemeral 命令当场变
 *     persistent,residues 失真。
 * 这个前提此前只由前端 src/data/command.ts 的 buildArgv 保证,而 I-P1 说**绕过前端不得获得额外
 * 执行能力** —— 在这里恰恰能获得。所以这道闸必须在 Host 侧,不能在前端。
 */
function buildArgvConstraint(command) {
  const args = command.args ?? []
  return {
    flags: new Set(args.filter((a) => !a.positional).map((a) => `--${a.name}`)),
    positionals: args.filter((a) => a.positional).length,
  }
}

const FORMAT_FLAGS = new Set(['-f', '--format'])

function argvNotAllowed(commandKey, token) {
  const error = new RequestPolicyError(400, 'argv contains a token outside the reviewed command shape',
    `${commandKey}: ${token}`)
  error.reasonCode = 'argv-not-allowed'
  return error
}

export function assertDeclaredArgvOnly(argv, constraint, commandKey) {
  let positionalsSeen = 0
  for (let index = 2; index < argv.length; index += 1) {
    const token = argv[index]

    // `--flag=value` 形式:值内联,不消费下一个 token。
    if (token.startsWith('--') && token.includes('=')) {
      const name = token.slice(0, token.indexOf('='))
      if (!FORMAT_FLAGS.has(name) && !constraint.flags.has(name)) throw argvNotAllowed(commandKey, token)
      continue
    }

    if (FORMAT_FLAGS.has(token) || constraint.flags.has(token)) {
      // 值必须存在且**不得以 `-` 开头**。否则 `--limit --trace` 会把 `--trace` 当成 limit 的值放行,
      // 而 commander 那边照样把它解析成一个开着的全局标志 —— 闸门形同虚设。
      const value = argv[index + 1]
      if (typeof value !== 'string' || value.startsWith('-')) throw argvNotAllowed(commandKey, token)
      index += 1
      continue
    }

    // 到这里仍以 `-` 开头的,一律是未声明的标志(含 `-v` 一类短选项)。
    if (token.startsWith('-')) throw argvNotAllowed(commandKey, token)

    positionalsSeen += 1
    if (positionalsSeen > constraint.positionals) throw argvNotAllowed(commandKey, token)
  }
}

export function buildExecutionPolicy(snapshot) {
  if (!Array.isArray(snapshot.commands)) {
    throw new Error('Catalog snapshot has no commands array')
  }

  const decisions = buildPolicyDecisions(snapshot)
  const decisionByKey = new Map(decisions.map((d) => [d.commandKey, d]))

  // **不进 decisions、不上 wire**:/catalog/effective 只下发 policy.decisions,
  // 这张表是 Host 内部的执行期约束,前端无从看见也不需要看见。
  const argvConstraintByKey = new Map()
  const browserTiers = [BROWSER_COOKIE_READ_PILOT, BROWSER_ACCOUNT_SWITCH, BROWSER_DOT_CHAT, BROWSER_SITE_WRITE, BROWSER_LOCAL_SAVE]
  for (const command of snapshot.commands) {
    if (!browserTiers.some((tier) => tier.has(command.command))) continue
    argvConstraintByKey.set(command.command, buildArgvConstraint(command))
  }

  // 同样只在 Host 内部:审定记录里显式声明了更长执行预算的命令(审定 §4.5)。
  const timeoutMsByKey = new Map()
  for (const [commandKey, record] of REVIEWED_RECORDS) {
    if (record.commandTimeoutMs) timeoutMsByKey.set(commandKey, record.commandTimeoutMs)
  }

  // allowedCommands 改由判决派生 —— 与 decisions **单一事实源**,不再是并行的第二套规则。
  //
  // **它是「判决可执行」的计数视图,不是准入依据。** 准入的唯一入口是
  // `decisionByKey` + `validateStartRequest`;本集合唯一的消费点是 index.mjs 的报数
  // (readiness 的 policyCommands 与启动日志),不参与任何放行判断。
  // **Task 4 埋下「antigravity/recent-paths 可无确认执行」那个洞,成因正是它:**
  // 它把 acknowledgement-required 也算作「allowed」,而当时 /start 读的就是它——
  // 于是「判决说需要确认」在执行面上等价于「放行」。名字比职责大,别再拿它当白名单。
  // (重命名是后续候选,本 task 不动。)
  const allowedCommands = new Set(
    decisions
      .filter((d) => d.state === 'ready' || d.state === 'acknowledgement-required')
      .map((d) => d.commandKey),
  )

  // **deniedCommands 只含显式 deny,不是「所有被拒命令」的全集。** 算法第 7 步能产出
  // denied/tier-threshold,那些命令不进本表;unknown 的更不在。别拿它当全集用——
  // 要判「这条命令能不能跑」只有一个事实源:decisionByKey。
  // Task 6 把 validateStartRequest 改成读判决后,本表**已无运行时消费点**,
  // 只剩下面 description 里的计数;而那句措辞正是「显式 deny K 条」,与本表语义相符。
  const deniedCommands = new Map()
  for (const [commandKey, rule] of Object.entries(COMMAND_POLICY_OVERRIDES)) {
    if (rule?.decision !== 'deny') continue
    deniedCommands.set(commandKey, rule.reason)
  }

  // description 是**用户可见文案**:host-server.mjs 把它当 /health 的 executionPolicy 字段下发,
  // index.mjs 打进启动日志。所以它必须说的是**当前真实的事实源**。
  // 旧文案写着 `access=read, strategy=public, browser=false` —— 那正是 spec §4.3 已废除的三条件。
  // 留着就是对用户说假话。
  const tierCount = decisions.filter((d) => (
    d.decisionSource === 'tier-evaluation'
    && (d.state === 'ready' || d.state === 'acknowledgement-required')
  )).length

  return {
    opencliVersion: snapshot.opencliVersion,
    allowedCommands,
    deniedCommands,
    decisions,
    decisionByKey,
    argvConstraintByKey,
    timeoutMsByKey,
    description: `逐命令判决:tier 审定放行 ${tierCount} 条;`
      + `显式 deny ${deniedCommands.size} 条,其余一律 unknown 拒绝(fail-closed)`,
  }
}

export function loadExecutionPolicy(catalogPath) {
  const snapshot = JSON.parse(readFileSync(catalogPath, 'utf8').replace(/^\uFEFF/, ''))
  return buildExecutionPolicy(snapshot)
}

function assertPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new RequestPolicyError(400, 'Request body must be a JSON object')
  }
}

function requestedFormat(argv) {
  let format
  for (let index = 2; index < argv.length; index += 1) {
    const token = argv[index]
    if (token === '-f' || token === '--format') {
      format = argv[index + 1]
      index += 1
    } else if (token.startsWith('--format=')) {
      format = token.slice('--format='.length)
    }
  }
  return format
}

export function validateStartRequest(value, policy, {
  maxArgv = 128,
  maxTokenLength = 8192,
} = {}) {
  assertPlainObject(value)
  const { runId, commandKey, argv } = value

  if (typeof runId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(runId)) {
    throw new RequestPolicyError(400, 'Invalid runId')
  }
  if (typeof commandKey !== 'string' || !/^[^\s/]+\/[^\s/]+$/.test(commandKey)) {
    throw new RequestPolicyError(400, 'Invalid commandKey')
  }
  if (!Array.isArray(argv) || argv.length < 2 || argv.length > maxArgv) {
    throw new RequestPolicyError(400, 'argv must contain 2 to 128 tokens')
  }
  if (argv.some((token) => typeof token !== 'string' || token.length > maxTokenLength || token.includes('\0'))) {
    throw new RequestPolicyError(400, 'argv contains an invalid token')
  }

  const argvCommandKey = `${argv[0]}/${argv[1]}`
  if (commandKey !== argvCommandKey) {
    throw new RequestPolicyError(400, 'commandKey does not match argv', `${commandKey} != ${argvCommandKey}`)
  }
  // 按**判决**分派(spec §6.3 状态码表)。此前这里读的是 allowedCommands.has(),
  // 而 allowedCommands 含 acknowledgement-required —— 于是 antigravity/recent-paths
  // 自 Task 4 起可以**无确认执行**。下面的 428 分支就是补上那个洞。
  const decision = policy.decisionByKey?.get(commandKey)
  if (!decision || decision.state === 'denied' || decision.state === 'unknown') {
    // summary 保持不变(冻结契约:前端 summary 常显 / detail 按需展开)。
    // unknown 与 denied 同归 403——对调用方而言「未审定」同样是拒绝;由 reasonCode 区分。
    const error = new RequestPolicyError(403, 'Command is outside the P0-B execution policy',
      decision?.reason ? `${commandKey}: ${decision.reason}` : commandKey)
    error.reasonCode = decision?.reasonCode ?? 'no-decision'
    throw error
  }
  // 这两支必须早于放行,且**晚于**上面的 denied/unknown ——
  // 否则带一个 fingerprint 就能把 denied 命令送进执行面。acknowledgement 只防误点,
  // 不是安全授权 [I-P5];执行边界是上面那道 403。
  if (decision.state === 'acknowledgement-required') {
    const supplied = value.acknowledgement?.fingerprint
    if (typeof supplied !== 'string') {
      const error = new RequestPolicyError(428, 'Command requires an acknowledgement', commandKey)
      error.reasonCode = 'acknowledgement-required'
      throw error
    }
    if (supplied !== decision.fingerprint) {
      const error = new RequestPolicyError(409, 'Acknowledgement fingerprint is stale',
        '重新拉取 /catalog/effective 后再确认')
      error.reasonCode = 'fingerprint-stale'
      throw error
    }
  }
  // 试点命令的 argv 白名单。必须晚于上面的判决分派(denied/unknown 该拿 403 而不是 400),
  // 早于放行。见 assertDeclaredArgvOnly 的 docstring:它兑现的是审定记录里
  // `effects: []` / `residues: []` 所依赖的那个前提。
  const argvConstraint = policy.argvConstraintByKey?.get(commandKey)
  if (argvConstraint) assertDeclaredArgvOnly(argv, argvConstraint, commandKey)

  if (requestedFormat(argv) !== 'json') {
    throw new RequestPolicyError(400, 'P0-B requires explicit JSON output', 'append -f json to argv')
  }

  const timeoutMs = policy.timeoutMsByKey?.get(commandKey)
  return { runId, commandKey, argv: [...argv], ...(timeoutMs ? { timeoutMs } : {}) }
}

export function validateCancelRequest(value) {
  assertPlainObject(value)
  if (typeof value.runId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value.runId)) {
    throw new RequestPolicyError(400, 'Invalid runId')
  }
  return { runId: value.runId }
}
