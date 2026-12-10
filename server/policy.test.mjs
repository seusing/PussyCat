// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildExecutionPolicy,
  COMMAND_POLICY_OVERRIDES,
  RequestPolicyError,
  loadExecutionPolicy,
  validateCancelRequest,
  validateStartRequest,
} from './policy.mjs'
import { reviewShapeHash } from './policy-fingerprint.mjs'

const catalogPath = resolve('public/catalog.snapshot.json')
const policy = loadExecutionPolicy(catalogPath)
const snapshot = JSON.parse(readFileSync(catalogPath, 'utf8').replace(/^﻿/, ''))

describe('命令策略覆盖表(P1-B 能力模型的种子)', () => {
  it('deny 优先:满足全部派生条件也照样被拿掉', () => {
    const target = snapshot.commands.find((c) => c.command === 'paperreview/review')
    // **先钉住前提**:它确实满足派生规则。哪天 catalog 把它改成 browser=true,
    // 下面那条断言就会因为"它本来就不该在里面"而变成假绿 —— 这几行让那种情况当场失败。
    expect(target).toBeDefined()
    expect(target.access).toBe('read')
    expect(target.strategy).toBe('public')
    expect(target.browser).toBe(false)

    // **这一条是本用例的命门。** 只断言「不在允许集里」对 deny 已**失去敏感度**:
    // paperreview/review 的 strategy==='public' 过不了
    // tierOf,所以就算把第 1 步的 deny 短路整个关掉,它照样落 unknown/no-tier、照样不在允许集,
    // 用例仍然全绿 —— 名字写着「deny 优先」,却对 deny 是死的。
    // 钉住**判决来源**才能真的守住 I-P3:关掉第 1 步,这行立刻红。
    expect(policy.decisionByKey.get('paperreview/review').decisionSource).toBe('explicit-deny')
    expect(policy.allowedCommands.has('paperreview/review')).toBe(false)
  })

  it('只做减法:派生集恰好少掉被 deny 的那些,既有命令不受影响', () => {
    // 事实源已换成判决(Task 4:allowedCommands 由 decisions 派生),但**断言的仍是关系
    // 而非魔法数字** —— catalog 漂移时不会误红,deny 没生效时一定红。
    const runnable = policy.decisions
      .filter((d) => d.state === 'ready' || d.state === 'acknowledgement-required')
      .map((d) => d.commandKey)
    expect([...policy.allowedCommands].sort()).toEqual([...runnable].sort())
    // 「只做减法」在新事实源下的形式:被 deny 的命令必然不可执行,且判决说得出**为什么**。
    for (const [key, rule] of Object.entries(COMMAND_POLICY_OVERRIDES)) {
      if (rule.decision !== 'deny') continue
      expect(policy.allowedCommands.has(key), key).toBe(false)
      expect(policy.decisionByKey.get(key).decisionSource, key).toBe('explicit-deny')
    }
    expect(policy.allowedCommands.has('trae-cn/setup')).toBe(true)
  })

  it('deny 理由进入 403 detail,而不是只回一个命令名', () => {
    let thrown
    try {
      validateStartRequest({
        runId: 'run-1',
        commandKey: 'paperreview/review',
        argv: ['paperreview', 'review', 'tok', '-f', 'json'],
      }, policy)
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(RequestPolicyError)
    expect(thrown.statusCode).toBe(403)
    expect(thrown.detail).toContain('capability token')
  })

  it('覆盖表里的陈旧 key 会被抓出来(CI 门)', () => {
    const known = new Set(snapshot.commands.map((c) => c.command))
    const stale = Object.keys(COMMAND_POLICY_OVERRIDES).filter((key) => !known.has(key))
    expect(stale).toEqual([])
  })

  it('覆盖表只允许 deny —— 写错的 allow 会**扩大**执行面,代价与写错 deny 不对称', () => {
    const nonDeny = Object.entries(COMMAND_POLICY_OVERRIDES)
      .filter(([, rule]) => rule.decision !== 'deny')
    expect(nonDeny).toEqual([])
  })

  it('description 不再声称执行面完全由三条件决定', () => {
    // 原断言是 `.toContain('覆盖表')` —— 对着字面写三条件的文案**照样绿**,挡不住它要挡的东西。
    // description 是用户可见文案(/health 的 executionPolicy 字段 + 启动日志),
    // 说的必须是当前真实事实源。故改成**能挡住旧文案**的形式。
    expect(policy.description).not.toContain('access=read')
    expect(policy.description).not.toContain('strategy=public')
    expect(policy.description).not.toContain('browser=false')
    // 正向:必须点名真正的来源(tier 审定、显式 deny)与 fail-closed 缺省;已退役的 legacy 不得再出现
    expect(policy.description).not.toContain('legacy')
    expect(policy.description).toContain('tier')
    expect(policy.description).toContain('deny')
    expect(policy.description).toContain('fail-closed')
  })

  it('直接调用唯一咽喉 buildExecutionPolicy 时 deny 仍优先', () => {
    const built = buildExecutionPolicy({
      opencliVersion: '9.9.9',
      commands: [
        { command: 'paperreview/review', access: 'read', strategy: 'public', browser: false },
        { command: 'demo/ok', access: 'read', strategy: 'public', browser: false },
      ],
    })
    // 正向控制:证明这次调用确实产出了判决(demo/ok 不落任何 tier,允许集为空是
    // fail-closed 的预期行为,故控制臂从 decisionByKey 取)。
    expect(built.decisionByKey.get('demo/ok')).toBeDefined()
    // deny 臂**加强**:钉住被拒的**原因**,而不只是「不在允许集里」——后者在空集上平凡成立。
    expect(built.decisionByKey.get('paperreview/review').decisionSource).toBe('explicit-deny')
    expect(built.allowedCommands.has('paperreview/review')).toBe(false)
    expect(built.deniedCommands.get('paperreview/review')).toContain('capability token')
  })
})

describe('判决与允许集的单一事实源(Task 4 新增守卫)', () => {
  it('allowedCommands 与判决恒等 —— 任一方向不一致即红', () => {
    const runnable = new Set(policy.decisions
      .filter((d) => d.state === 'ready' || d.state === 'acknowledgement-required')
      .map((d) => d.commandKey))
    // 方向一:允许集里的每一条,判决都必须认为它可执行(否则允许集比判决宽 = 绕过判决)
    for (const key of policy.allowedCommands) {
      expect(runnable.has(key), `${key} 在 allowedCommands 里,判决却不可执行`).toBe(true)
    }
    // 方向二:判决认为可执行的每一条,都必须在允许集里(否则判决比允许集宽 = 判决被吞)
    for (const key of runnable) {
      expect(policy.allowedCommands.has(key), `${key} 判决可执行,却不在 allowedCommands 里`).toBe(true)
    }
    expect(policy.allowedCommands.size).toBe(runnable.size)
  })

  it('执行面恰为三条 local-direct、小红书的读取与点点、X / YouTube / B站的全部命令和 Google 趋势查询,原三条件派生集全部不可执行', () => {
    // 只断言总数挡不住「少一条、多进来别的一条」——必须钉住**成员本身**:一百零四条**逐条列名**,任何额外命令都会红。
    // 原三条件派生集(read+public+browser=false 减 deny)不再有基线承接,也没有人工审定,
    // opencli 1.8.8 升级时明确接受这部分执行面收缩(spec §4.1.2)。
    const threeConditionDerived = new Set(snapshot.commands
      .filter((c) => c.access === 'read' && c.strategy === 'public' && c.browser === false)
      .map((c) => c.command)
      .filter((k) => COMMAND_POLICY_OVERRIDES[k]?.decision !== 'deny'))
    expect([...policy.allowedCommands].sort()).toEqual([
      'antigravity/recent-paths', 'bilibili/comment', 'bilibili/comments', 'bilibili/creator-stats',
      'bilibili/download', 'bilibili/dynamic', 'bilibili/favorite', 'bilibili/feed', 'bilibili/feed-detail',
      'bilibili/follow', 'bilibili/following', 'bilibili/history', 'bilibili/hot', 'bilibili/login', 'bilibili/me',
      'bilibili/ranking', 'bilibili/search', 'bilibili/subtitle', 'bilibili/summary', 'bilibili/switch-account',
      'bilibili/unfollow', 'bilibili/user-videos', 'bilibili/video', 'bilibili/whoami', 'google-trends/explore',
      'mercury/reimbursement-plan', 'trae-cn/setup', 'twitter/accept', 'twitter/article', 'twitter/block', 'twitter/bookmark',
      'twitter/bookmark-folder', 'twitter/bookmark-folders', 'twitter/bookmarks', 'twitter/collection',
      'twitter/delete', 'twitter/device-follow', 'twitter/download', 'twitter/follow', 'twitter/follow-batch',
      'twitter/followers', 'twitter/following', 'twitter/hide-reply', 'twitter/like', 'twitter/likes',
      'twitter/list-add', 'twitter/list-add-batch', 'twitter/list-create', 'twitter/list-delete',
      'twitter/list-remove', 'twitter/list-remove-batch', 'twitter/list-tweets', 'twitter/lists', 'twitter/login',
      'twitter/mute-word', 'twitter/notifications', 'twitter/post', 'twitter/profile', 'twitter/quote',
      'twitter/reply', 'twitter/reply-dm', 'twitter/retweet', 'twitter/search', 'twitter/switch-account',
      'twitter/thread', 'twitter/timeline', 'twitter/trending', 'twitter/tweets', 'twitter/unblock',
      'twitter/unbookmark', 'twitter/unfollow', 'twitter/unlike', 'twitter/unretweet', 'twitter/whoami',
      'xiaohongshu-dot/chat', 'xiaohongshu-dot/stop', 'xiaohongshu/ask', 'xiaohongshu/collections',
      'xiaohongshu/comments', 'xiaohongshu/feed', 'xiaohongshu/liked', 'xiaohongshu/note', 'xiaohongshu/saved',
      'xiaohongshu/search', 'xiaohongshu/switch-account', 'xiaohongshu/user-posts', 'xiaohongshu/whoami',
      'youtube/channel', 'youtube/comments', 'youtube/feed', 'youtube/history', 'youtube/like', 'youtube/login',
      'youtube/playlist', 'youtube/search', 'youtube/subscribe', 'youtube/subscriptions', 'youtube/switch-account',
      'youtube/transcript', 'youtube/unlike', 'youtube/unsubscribe', 'youtube/video', 'youtube/watch-later',
      'youtube/whoami',
    ])
    expect(threeConditionDerived.size).toBeGreaterThan(0)
    expect([...threeConditionDerived].filter((k) => policy.allowedCommands.has(k))).toEqual([])
  })

  it('注入缝不经 buildExecutionPolicy 透传 —— 传第二参也不改变任何判决', () => {
    // 今天这道缝在生产面不可达(buildExecutionPolicy 形参只有 snapshot、内部调用不带第二参、
    // HTTP 面够不着),但**此前没有任何断言钉住它**:将来有人给它加个 opts 往下转发,
    // 测试套件看不见。这里伪造一条**会放大执行面**的记录——若透传,
    // trae-solo/state-get 就从 unknown 变成 ready。
    const host = snapshot.commands.find((c) => c.command === 'trae-solo/state-get')
    const forged = new Map([['trae-solo/state-get', {
      reviewedAgainst: reviewShapeHash(host, snapshot.opencliVersion),
      metadata: {
        executionPath: 'direct-node', authorities: [], exposure: 'public',
        effects: [], credentialFlow: 'none', residues: [],
      },
    }]])
    const built = buildExecutionPolicy(snapshot, { records: forged })
    expect(built.decisionByKey.get('trae-solo/state-get').state).toBe('unknown')
    expect(built.decisions).toEqual(policy.decisions)
  })
})

describe('P0-B execution policy', () => {
  it('allows trae-cn/setup and pins catalog/OpenCLI version', () => {
    expect(policy.opencliVersion).toBe('1.8.8')
    expect(policy.allowedCommands.has('trae-cn/setup')).toBe(true)
    expect(validateStartRequest({
      runId: 'run-1',
      commandKey: 'trae-cn/setup',
      argv: ['trae-cn', 'setup', '-f', 'json'],
    }, policy)).toEqual({
      runId: 'run-1',
      commandKey: 'trae-cn/setup',
      argv: ['trae-cn', 'setup', '-f', 'json'],
    })
  })

  it('rejects commandKey/argv mismatch and commands outside public read scope', () => {
    expect(() => validateStartRequest({
      runId: 'run-1',
      commandKey: '36kr/news',
      argv: ['bbc', 'news', '-f', 'json'],
    }, policy)).toThrow(/does not match/)

    expect(() => validateStartRequest({
      runId: 'run-2',
      commandKey: '12306/login',
      argv: ['12306', 'login', '-f', 'json'],
    }, policy)).toThrow(RequestPolicyError)
  })

  it('requires explicit JSON as the effective output format', () => {
    expect(() => validateStartRequest({
      runId: 'run-1',
      commandKey: 'trae-cn/setup',
      argv: ['trae-cn', 'setup'],
    }, policy)).toThrow(/explicit JSON/)
    expect(() => validateStartRequest({
      runId: 'run-2',
      commandKey: 'trae-cn/setup',
      argv: ['trae-cn', 'setup', '-f', 'json', '--format=yaml'],
    }, policy)).toThrow(/explicit JSON/)
  })

  it('validates cancel run ids', () => {
    expect(validateCancelRequest({ runId: 'run:abc-1' })).toEqual({ runId: 'run:abc-1' })
    expect(() => validateCancelRequest({ runId: '../bad' })).toThrow(/Invalid runId/)
  })
})

// 改名自「buildExecutionPolicy: 纯函数过滤 read+public+browser=false」——
// 那个名字就是 spec §4.3 已**废除**的三条件规则本身。留着旧名字就是本仓反复栽过的「名字比内容大」。
it('buildExecutionPolicy: 三条件不再等于准入 —— 不落 tier 的命令一律 unknown/no-tier', () => {
  const policy = buildExecutionPolicy({
    opencliVersion: '9.9.9',
    commands: [
      { command: 'a/ok', access: 'read', strategy: 'public', browser: false },
      { command: 'a/write', access: 'write', strategy: 'public', browser: false },
      { command: 'a/priv', access: 'read', strategy: 'private', browser: false },
      { command: 'a/br', access: 'read', strategy: 'public', browser: true },
    ],
  })
  // a/ok 满足全部三条件,但 strategy 不是 local
  // (过不了 tierOf) → 落 unknown/no-tier。**这是 I-P2 fail-closed 的直接守卫**:
  // 没人审定过的命令不得可执行,比原来的「三条件即准入」更强。
  expect(policy.decisionByKey.get('a/ok').state).toBe('unknown')
  expect(policy.decisionByKey.get('a/ok').reasonCode).toBe('no-tier')
  expect([...policy.allowedCommands]).toEqual([])
  // 判决覆盖**全目录**,不是只发给「过了三条件」的那些。
  expect(policy.decisions).toHaveLength(4)
  for (const key of ['a/ok', 'a/write', 'a/priv', 'a/br']) {
    expect(policy.decisionByKey.get(key).state, key).toBe('unknown')
  }
  expect(policy.opencliVersion).toBe('9.9.9')
})

it('buildExecutionPolicy: commands 非数组 → throw', () => {
  expect(() => buildExecutionPolicy({})).toThrow()
})

describe('确认校验与状态码', () => {
  // 2026-10-29 起现行策略不再产生 acknowledgement-required,但协议仍定义这个状态
  // (428/409 分支保留),所以用手工构造的判决表守住它。
  const ackPolicy = {
    decisionByKey: new Map([['x/ack', { commandKey: 'x/ack', state: 'acknowledgement-required', fingerprint: 'fp-1' }]]),
  }
  const req = (over = {}) => ({ runId: 'run-1', commandKey: 'x/ack', argv: ['x', 'ack', '-f', 'json'], ...over })

  it('需确认但未带 acknowledgement → 428', () => {
    try { validateStartRequest(req(), ackPolicy); throw new Error('应当抛出') }
    catch (e) { expect(e.statusCode).toBe(428); expect(e.reasonCode).toBe('acknowledgement-required') }
  })

  it('fingerprint 不匹配 → 409', () => {
    try { validateStartRequest(req({ acknowledgement: { fingerprint: 'stale' } }), ackPolicy); throw new Error('应当抛出') }
    catch (e) { expect(e.statusCode).toBe(409); expect(e.reasonCode).toBe('fingerprint-stale') }
  })

  it('fingerprint 匹配 → 放行', () => {
    expect(validateStartRequest(req({ acknowledgement: { fingerprint: 'fp-1' } }), ackPolicy).commandKey).toBe('x/ack')
  })

  it('现行策略下全部一百零四条审定命令不带 acknowledgement 也放行', () => {
    expect(policy.allowedCommands.size).toBe(104)
    for (const key of policy.allowedCommands) {
      const request = { runId: 'r', commandKey: key, argv: [...key.split('/'), '-f', 'json'] }
      expect(validateStartRequest(request, policy).commandKey, key).toBe(key)
    }
  })

  it('ready 的命令不需要 acknowledgement', () => {
    expect(validateStartRequest({ runId: 'r', commandKey: 'trae-cn/setup',
      argv: ['trae-cn', 'setup', '-f', 'json'] }, policy).commandKey).toBe('trae-cn/setup')
  })

  it('unknown 的命令 → 403 且 reasonCode 区分原因', () => {
    try {
      validateStartRequest({ runId: 'r', commandKey: 'trae-solo/state-get',
        argv: ['trae-solo', 'state-get', '-f', 'json'] }, policy)
      throw new Error('应当抛出')
    } catch (e) { expect(e.statusCode).toBe(403); expect(e.reasonCode).toBe('metadata-missing') }
  })

  it('显式 deny 的命令 → 403,reasonCode 与 unknown 区分得开', () => {
    try {
      validateStartRequest({ runId: 'r', commandKey: 'paperreview/review',
        argv: ['paperreview', 'review', 'tok', '-f', 'json'] }, policy)
      throw new Error('应当抛出')
    } catch (e) {
      expect(e.statusCode).toBe(403)
      expect(e.reasonCode).toBe('explicit-deny')      // 与 metadata-missing 那条互为对照
    }
  })

  it('结构非法 → 400,不被判决分派吞掉', () => {
    try { validateStartRequest({ runId: 'r', commandKey: 'trae-cn/setup', argv: 'not-an-array' }, policy); throw new Error('应当抛出') }
    catch (e) { expect(e.statusCode).toBe(400) }
  })
})

// ——— 试点命令的 argv 白名单(审定 §1.2 口径 F 的 P0)————————————————————————
// 为什么必须有这一层:`--trace` / `--site-session` / `--keep-tab` / `--window` 是 opencli 的
// **运行时全局选项**,不是 manifest args,因此不进 reviewShapeHash。而八条审定记录里
// `effects: []` 与 `residues: []` 的成立**以「不追加这些选项」为前提**。该前提此前只由前端
// buildArgv 保证 —— 而 I-P1 说绕过前端不得获得额外执行能力,这里恰恰能获得。
describe('试点 argv 白名单:只接受声明过的 flag 加 -f json', () => {
  const ack = policy.decisionByKey.get('xiaohongshu/feed').fingerprint
  const start = (argv, over = {}) => validateStartRequest({
    runId: 'r', commandKey: 'xiaohongshu/feed', argv,
    acknowledgement: { fingerprint: ack }, ...over,
  }, policy)

  it('声明过的 flag(--limit)照常放行 —— 白名单不是把命令锁死', () => {
    expect(start(['xiaohongshu', 'feed', '--limit', '20', '-f', 'json']).commandKey)
      .toBe('xiaohongshu/feed')
  })

  it('零 flag 也放行', () => {
    expect(start(['xiaohongshu', 'feed', '-f', 'json']).commandKey).toBe('xiaohongshu/feed')
  })

  it('只有审定记录声明了执行预算的命令才带 timeoutMs(客户端 --timeout 不影响它)', () => {
    expect(start(['xiaohongshu', 'feed', '-f', 'json'])).not.toHaveProperty('timeoutMs')
    expect(validateStartRequest({
      runId: 'r', commandKey: 'xiaohongshu/user-posts',
      argv: ['xiaohongshu', 'user-posts', 'u1', '--timeout', '30', '-f', 'json'],
      acknowledgement: { fingerprint: policy.decisionByKey.get('xiaohongshu/user-posts').fingerprint },
    }, policy).timeoutMs).toBe(630_000)
  })

  it.each([
    ['--trace', ['xiaohongshu', 'feed', '--trace', 'on', '-f', 'json']],
    ['--site-session', ['xiaohongshu', 'feed', '--site-session', 'persistent', '-f', 'json']],
    ['--keep-tab', ['xiaohongshu', 'feed', '--keep-tab', 'true', '-f', 'json']],
    ['--window', ['xiaohongshu', 'feed', '--window', 'foreground', '-f', 'json']],
    ['--profile', ['xiaohongshu', 'feed', '--profile', 'other', '-f', 'json']],
    ['--trace=on(等号形式)', ['xiaohongshu', 'feed', '--trace=on', '-f', 'json']],
    ['-v(短选项)', ['xiaohongshu', 'feed', '-v', '-f', 'json']],
    ['裸位置参数(本命令声明 0 个位置参数)', ['xiaohongshu', 'feed', 'extra', '-f', 'json']],
  ])('%s → 400/argv-not-allowed', (_name, argv) => {
    try {
      start(argv)
      throw new Error('应当抛出')
    } catch (e) {
      expect(e).toBeInstanceOf(RequestPolicyError)
      expect(e.statusCode).toBe(400)
      expect(e.reasonCode).toBe('argv-not-allowed')
    }
  })

  it('声明过的 flag 后面塞标志当"值"也拦得住 —— --limit --trace 不得放行', () => {
    // 若只做「flag 名在白名单里」检查、无条件吃掉下一个 token,`--trace` 会被当成 --limit 的值
    // 混过去,而 commander 那边照样把它解析成一个开着的全局标志。
    try {
      start(['xiaohongshu', 'feed', '--limit', '--trace', '-f', 'json'])
      throw new Error('应当抛出')
    } catch (e) {
      expect(e.statusCode).toBe(400)
      expect(e.reasonCode).toBe('argv-not-allowed')
    }
  })

  it('白名单**只作用于浏览器分组的命令** —— 其余已放行命令(local-direct 三条)的 argv 形状不受影响', () => {
    // 范围有意收窄:白名单只挂在浏览器分组的成员上,贸然收紧会波及未审定过 argv 形状的命令。
    // 这条同时是**误伤守卫**:白名单若漏挂成全局,这里会红。
    expect(policy.argvConstraintByKey.has('trae-cn/setup')).toBe(false)
    expect(validateStartRequest({
      runId: 'r', commandKey: 'trae-cn/setup', argv: ['trae-cn', 'setup', '--trace', 'on', '-f', 'json'],
    }, policy).commandKey).toBe('trae-cn/setup')
  })

  it('浏览器分组的每条命令(读取、登录与切换账号、点点、站点写操作、存到本机)都挂上了约束,且 flags 与位置参数数恰为各自 manifest 声明的', () => {
    const expected = new Map([
      ['xiaohongshu/whoami', [[], 0]],
      ['xiaohongshu/feed', [['--limit'], 0]],
      ['xiaohongshu/saved', [['--collection', '--id', '--limit', '--list-collections'], 0]],
      ['xiaohongshu/collections', [['--id', '--limit'], 0]],
      ['xiaohongshu/liked', [['--id', '--limit'], 0]],
      ['xiaohongshu/search', [['--limit', '--sort', '--time', '--type'], 1]],
      ['xiaohongshu/user-posts', [['--keyword', '--range', '--sort', '--timeout'], 1]],
      ['xiaohongshu/note', [[], 1]],
      ['xiaohongshu/comments', [['--limit', '--with-replies'], 1]],
      ['bilibili/whoami', [[], 0]],
      ['bilibili/hot', [['--limit'], 0]],
      ['twitter/whoami', [[], 0]],
      ['twitter/timeline', [['--limit', '--top-by-engagement', '--type'], 0]],
      ['youtube/whoami', [[], 0]],
      ['youtube/subscriptions', [['--limit'], 0]],
      ['xiaohongshu/switch-account', [['--timeout'], 0]],
      ['bilibili/switch-account', [['--timeout'], 0]],
      ['twitter/switch-account', [['--timeout'], 0]],
      ['youtube/switch-account', [['--timeout'], 0]],
      ['xiaohongshu-dot/chat', [['--conversation', '--timeout'], 1]],
      ['xiaohongshu-dot/stop', [[], 0]],
      ['xiaohongshu/ask', [['--source-limit', '--timeout'], 1]],
      // X / YouTube / B站的其余命令(2026-12-02)
      ['bilibili/comment', [['--execute', '--parent'], 2]],
      ['bilibili/comments', [['--limit', '--parent', '--top'], 1]],
      ['bilibili/creator-stats', [[], 1]],
      ['bilibili/download', [['--force', '--output', '--page', '--quality'], 1]],
      ['bilibili/dynamic', [['--limit'], 0]],
      ['bilibili/favorite', [['--fid', '--limit', '--page'], 0]],
      ['bilibili/feed', [['--limit', '--pages', '--type'], 1]],
      ['bilibili/feed-detail', [[], 1]],
      ['bilibili/follow', [[], 1]],
      ['bilibili/following', [['--limit', '--page'], 1]],
      ['bilibili/history', [['--limit'], 0]],
      ['bilibili/login', [['--timeout'], 0]],
      ['bilibili/me', [[], 0]],
      ['bilibili/ranking', [['--limit'], 0]],
      ['bilibili/search', [['--limit', '--page', '--type'], 1]],
      ['bilibili/subtitle', [['--lang', '--page'], 1]],
      ['bilibili/summary', [[], 1]],
      ['bilibili/unfollow', [[], 1]],
      ['bilibili/user-videos', [['--limit', '--order', '--page'], 1]],
      ['bilibili/video', [['--page'], 1]],
      ['twitter/accept', [['--max', '--timeout'], 1]],
      ['twitter/article', [[], 1]],
      ['twitter/block', [[], 1]],
      ['twitter/bookmark', [[], 1]],
      ['twitter/bookmark-folder', [['--limit', '--top-by-engagement'], 1]],
      ['twitter/bookmark-folders', [[], 0]],
      ['twitter/bookmarks', [['--all', '--limit', '--max-pages', '--output-file', '--resume-file', '--top-by-engagement'], 0]],
      ['twitter/collection', [['--limit', '--page-delay', '--until'], 1]],
      ['twitter/delete', [[], 1]],
      ['twitter/device-follow', [['--limit', '--top-by-engagement'], 0]],
      ['twitter/download', [['--limit', '--output', '--tweet-url'], 1]],
      ['twitter/follow', [[], 1]],
      ['twitter/follow-batch', [['--delay-ms'], 1]],
      ['twitter/followers', [['--limit'], 1]],
      ['twitter/following', [['--limit'], 1]],
      ['twitter/hide-reply', [[], 1]],
      ['twitter/like', [[], 1]],
      ['twitter/likes', [['--all', '--limit', '--max-pages', '--output-file', '--resume-file', '--top-by-engagement'], 1]],
      ['twitter/list-add', [[], 2]],
      ['twitter/list-add-batch', [['--interval', '--timeout'], 2]],
      ['twitter/list-create', [['--description', '--mode'], 1]],
      ['twitter/list-delete', [['--confirm', '--timeout'], 1]],
      ['twitter/list-remove', [[], 2]],
      ['twitter/list-remove-batch', [['--interval', '--timeout'], 2]],
      ['twitter/list-tweets', [['--limit', '--top-by-engagement'], 1]],
      ['twitter/lists', [['--limit'], 0]],
      ['twitter/login', [['--timeout'], 0]],
      ['twitter/mute-word', [[], 1]],
      ['twitter/notifications', [['--limit'], 0]],
      ['twitter/post', [['--images'], 1]],
      ['twitter/profile', [[], 1]],
      ['twitter/quote', [['--image', '--image-url'], 2]],
      ['twitter/reply', [['--image', '--image-url'], 2]],
      ['twitter/reply-dm', [['--max', '--skip-replied', '--timeout'], 1]],
      ['twitter/retweet', [[], 1]],
      ['twitter/search', [['--exclude', '--filter', '--from', '--has', '--limit', '--product', '--top-by-engagement'], 1]],
      ['twitter/thread', [['--limit', '--top-by-engagement'], 1]],
      ['twitter/trending', [['--limit'], 0]],
      ['twitter/tweets', [['--limit', '--page-delay', '--top-by-engagement'], 1]],
      ['twitter/unblock', [[], 1]],
      ['twitter/unbookmark', [[], 1]],
      ['twitter/unfollow', [[], 1]],
      ['twitter/unlike', [[], 1]],
      ['twitter/unretweet', [[], 1]],
      ['youtube/channel', [['--limit'], 1]],
      ['youtube/comments', [['--limit'], 1]],
      ['youtube/feed', [['--limit'], 0]],
      ['youtube/history', [['--limit'], 0]],
      ['youtube/like', [[], 1]],
      ['youtube/login', [['--timeout'], 0]],
      ['youtube/playlist', [['--limit'], 1]],
      ['youtube/search', [['--limit', '--sort', '--type', '--upload'], 1]],
      ['youtube/subscribe', [[], 1]],
      ['youtube/transcript', [['--lang', '--mode'], 1]],
      ['youtube/unlike', [[], 1]],
      ['youtube/unsubscribe', [[], 1]],
      ['youtube/video', [[], 1]],
      ['youtube/watch-later', [['--limit'], 0]],
      // Google 趋势(2026-12-09)
      ['google-trends/explore', [['--geo', '--property', '--time', '--timeout'], 1]],
    ])
    expect([...policy.argvConstraintByKey.keys()].sort()).toEqual([...expected.keys()].sort())
    for (const [key, [flags, positionals]] of expected) {
      const constraint = policy.argvConstraintByKey.get(key)
      expect([...constraint.flags].sort(), key).toEqual(flags)
      expect(constraint.positionals, key).toBe(positionals)
    }
  })

  it('denied/unknown 优先于 argv 白名单 —— 带非法 flag 的被拒命令仍得 403,不是 400', () => {
    // 顺序是语义:先判「这条命令能不能跑」,再判「这次调用的形状对不对」。
    try {
      validateStartRequest({
        runId: 'r', commandKey: 'paperreview/review',
        argv: ['paperreview', 'review', 'tok', '--trace', 'on', '-f', 'json'],
      }, policy)
      throw new Error('应当抛出')
    } catch (e) {
      expect(e.statusCode).toBe(403)
      expect(e.reasonCode).toBe('explicit-deny')
    }
  })
})
