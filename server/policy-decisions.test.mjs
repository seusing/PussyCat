// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildPolicyDecisions } from './policy.mjs'
import { reviewShapeHash } from './policy-fingerprint.mjs'
import { BROWSER_LOCAL_SAVE, BROWSER_SITE_WRITE, REVIEWED_RECORDS } from './policy-metadata.mjs'

const snapshot = JSON.parse(readFileSync(resolve('public/catalog.snapshot.json'), 'utf8').replace(/^﻿/, ''))
const byKey = (decisions) => new Map(decisions.map((d) => [d.commandKey, d]))
const decisions = byKey(buildPolicyDecisions(snapshot))

describe('准入算法', () => {
  it('显式 deny 压过一切', () => {
    const d = decisions.get('paperreview/review')
    expect(d.state).toBe('denied')
    expect(d.decisionSource).toBe('explicit-deny')
    expect(d.reasonCode).toBe('explicit-deny')
  })

  it('三条审定命令进 tier-evaluation', () => {
    expect(decisions.get('trae-cn/setup').decisionSource).toBe('tier-evaluation')
    expect(decisions.get('trae-cn/setup').state).toBe('ready')
    expect(decisions.get('mercury/reimbursement-plan').state).toBe('ready')
    expect(decisions.get('antigravity/recent-paths').state).toBe('ready')           // 2026-10-29 起不再要求运行前确认
    expect(decisions.get('antigravity/recent-paths').fingerprint).toEqual(expect.any(String))
  })

  it('local tier 内未审定的命令 → unknown/metadata-missing', () => {
    const d = decisions.get('trae-solo/state-get')
    expect(d.state).toBe('unknown')
    expect(d.decisionSource).toBe('unclassified')
    expect(d.reasonCode).toBe('metadata-missing')
  })

  it('不在任何 tier → unknown/no-tier', () => {
    const d = decisions.get('xiaohongshu/login')     // write+cookie+browser
    expect(d.state).toBe('unknown')
    expect(d.reasonCode).toBe('no-tier')
  })

  it('审定过期(reviewShapeHash 变) → unknown/review-stale,而非仅要求重确认', () => {
    const drifted = { ...snapshot, commands: snapshot.commands.map((c) =>
      c.command === 'antigravity/recent-paths' ? { ...c, modulePath: 'other.js' } : c) }
    const d = byKey(buildPolicyDecisions(drifted)).get('antigravity/recent-paths')
    expect(d.state).toBe('unknown')
    expect(d.reasonCode).toBe('review-stale')
  })

  it('每条 decision 的必填性随 state 成立(全状态可构造)', () => {
    for (const d of decisions.values()) {
      expect(['ready', 'acknowledgement-required', 'denied', 'unknown']).toContain(d.state)
      expect(['explicit-deny', 'tier-evaluation', 'unclassified']).toContain(d.decisionSource)
      if (d.state === 'acknowledgement-required') expect(typeof d.fingerprint).toBe('string')
      if (d.decisionSource === 'tier-evaluation') expect(d.metadata).toBeDefined()
      if (d.decisionSource !== 'tier-evaluation') expect(d.metadata).toBeUndefined()
    }
  })

  it('每条命令恰好一个 decision,且覆盖全目录', () => {
    expect(decisions.size).toBe(snapshot.commands.length)
  })

  // 打包快照(1.8.8)里没有 twitter/list-members 和 youtube/comment(2.0.3 才有,见 policy-carry.test.mjs),
  // 所以浏览器读取是 15 + 39、站点写操作是 32。
  it('可执行面 = 三条 local-direct + 浏览器读取 + 登录与切换账号 + 点点 + 站点写操作 + 存到本机,且全部是 ready', () => {
    const runnable = [...decisions.values()].filter((d) => d.state === 'ready' || d.state === 'acknowledgement-required')
    expect(runnable.length).toBe(3 + (15 + 39 + 1) + (4 + 3) + 3 + 32 + 4)
    expect(runnable.every((d) => d.state === 'ready')).toBe(true)
  })

  // 上一条的「全状态」是遍历**恰好出现的**状态,证明不了各状态都能构造出来。
  // 这条把它钉死:现行策略会产生的三个 state、三个 decisionSource 必须各自真的出现过;
  // acknowledgement-required 自 2026-10-29 起不再产生(协议仍定义它)。
  it('三个 state 与三个 decisionSource 都真的出现,而非「恰好遇到的那几个」', () => {
    expect(new Set([...decisions.values()].map((d) => d.state)))
      .toEqual(new Set(['ready', 'denied', 'unknown']))
    expect(new Set([...decisions.values()].map((d) => d.decisionSource)))
      .toEqual(new Set(['explicit-deny', 'tier-evaluation', 'unclassified']))
  })
})

// ——— 注入夹具:覆盖真实三条记录**到不了**的算法出口 ————————————————
// 三条人工记录全部落在 local-direct 允许集内部,所以第 6 步的两个 unknown 出口、
// 第 7 步的 tier-threshold 出口(及其内部五个子条件)在真实数据下一条都走不到。
// 宿主选 trae-solo/state-get:它在 local-direct tier 内、本身未审定,不影响其它用例。
describe('准入算法 —— 真实数据到不了的出口(注入夹具)', () => {
  const HOST = 'trae-solo/state-get'
  const hostCommand = snapshot.commands.find((c) => c.command === HOST)
  const hostShape = reviewShapeHash(hostCommand, snapshot.opencliVersion)
  const BASE = {
    executionPath: 'direct-node', authorities: [], exposure: 'public',
    effects: [], credentialFlow: 'none', residues: [],
  }
  const decide = (patch) => byKey(buildPolicyDecisions(snapshot, {
    records: new Map([[HOST, { reviewedAgainst: hostShape, metadata: { ...BASE, ...patch } }]]),
  })).get(HOST)

  it('夹具本身必须能走到 tier-evaluation —— 否则下面每条都在测空气', () => {
    const d = decide({})
    expect(d.decisionSource).toBe('tier-evaluation')
    expect(d.state).toBe('ready')
  })

  it.each([
    ['exposure=unknown 早于阈值判定', { exposure: 'unknown' }, 'unknown', 'exposure-unknown'],
    ['residues=unknown 早于阈值判定', { residues: 'unknown' }, 'unknown', 'residue-unknown'],
    ['authorities 越界', { authorities: ['live-local-app'] }, 'denied', 'tier-threshold'],
    ['exposure 越界', { exposure: 'secret' }, 'denied', 'tier-threshold'],
    ['effects 非空', { effects: ['local-file-write'] }, 'denied', 'tier-threshold'],
    ['credentialFlow 非 none', { credentialFlow: 'consume' }, 'denied', 'tier-threshold'],
    ['residues 非空', { residues: ['temp-file'] }, 'denied', 'tier-threshold'],
  ])('%s → %s/%s', (_name, patch, state, reasonCode) => {
    const d = decide(patch)
    expect(d.state).toBe(state)
    expect(d.reasonCode).toBe(reasonCode)
  })
})

// ——— browser-cookie-read-pilot ————————————————————————————————————————————
// 起初十五条的审定见 docs/specs/2026-07-30-browser-cookie-read-pilot-review.md;2026-12-02 并入 X / YouTube / B站的
// 其余读取命令,2026-12-09 并入 Google 趋势查询(审定写在 policy-metadata.mjs 的记录旁)。
// 这一组守的是三件事:成员真的进了 tier 且只能落 ready;**没进 tier 的同 cohort 命令
// 一条都没被带出来**;其余站点的 write/ui/intercept/download/login 继续被拒。
describe('browser-cookie-read-pilot', () => {
  const PILOT = [
    'xiaohongshu/whoami', 'xiaohongshu/feed', 'xiaohongshu/saved', 'xiaohongshu/collections', 'xiaohongshu/liked',
    'xiaohongshu/search', 'xiaohongshu/user-posts', 'xiaohongshu/note', 'xiaohongshu/comments',
    'bilibili/whoami', 'bilibili/hot',
    'twitter/whoami', 'twitter/timeline',
    'youtube/whoami', 'youtube/subscriptions',
    // 2026-12-02 并入(twitter/list-members 只在 2.0.3 里,不在打包快照)
    'twitter/article', 'twitter/bookmark-folder', 'twitter/bookmark-folders', 'twitter/collection', 'twitter/device-follow',
    'twitter/followers', 'twitter/following', 'twitter/list-tweets', 'twitter/lists', 'twitter/notifications',
    'twitter/profile', 'twitter/search', 'twitter/thread', 'twitter/trending', 'twitter/tweets',
    'youtube/channel', 'youtube/comments', 'youtube/feed', 'youtube/history', 'youtube/playlist', 'youtube/search',
    'youtube/transcript', 'youtube/video', 'youtube/watch-later',
    'bilibili/comments', 'bilibili/creator-stats', 'bilibili/dynamic', 'bilibili/favorite', 'bilibili/feed',
    'bilibili/feed-detail', 'bilibili/following', 'bilibili/history', 'bilibili/me', 'bilibili/ranking',
    'bilibili/search', 'bilibili/subtitle', 'bilibili/summary', 'bilibili/user-videos', 'bilibili/video',
    // 2026-12-09 并入
    'google-trends/explore',
  ]

  // 逐条一个用例(不塞进单个 for 循环):循环里第一条 expect 失败即抛,后面的命令根本不会被执行,
  // 于是「某条命令判决错了」与「测试压根没跑到它」在输出上长得一模一样。
  // 2026-10-29 起运行前不再确认:十五条一律 ready,fingerprint 与 metadata 照常下发。
  it.each(PILOT)('%s 进 tier-evaluation 且 ready,metadata 与 fingerprint 照常下发', (key) => {
    const d = decisions.get(key)
    expect(d, `${key} 不在判决表里`).toBeDefined()
    expect(d.decisionSource).toBe('tier-evaluation')
    expect(d.state).toBe('ready')
    expect(typeof d.fingerprint).toBe('string')
    expect(d.metadata.executionPath).toBe('browser-bridge')
    expect(d.metadata.credentialFlow).toBe('consume')
  })

  it('成员只能得 ready —— 不得出现 denied/unknown/acknowledgement-required', () => {
    for (const key of PILOT) {
      expect(decisions.get(key).state, key).toBe('ready')
    }
  })

  it('审定记录里的风险面照旧如实下发:browser-profile 与 personal / persistent-session 不因免确认而改写', () => {
    for (const key of PILOT) {
      expect(decisions.get(key).metadata.authorities, key).toContain('browser-profile')
    }
    expect(decisions.get('xiaohongshu/feed').metadata.exposure).toBe('personal')
    expect(decisions.get('bilibili/hot').metadata.exposure).toBe('public')
  })

  it('xiaohongshu/search、note、comments 读的是他人公开笔记,exposure 为 public', () => {
    for (const key of ['xiaohongshu/search', 'xiaohongshu/note', 'xiaohongshu/comments']) {
      expect(decisions.get(key).metadata.exposure, key).toBe('public')
    }
  })

  it('四条 whoami 的 persistent-session 如实进 metadata,并随判决下发', () => {
    for (const key of ['xiaohongshu/whoami', 'bilibili/whoami', 'twitter/whoami', 'youtube/whoami']) {
      expect(decisions.get(key).metadata.residues, key).toEqual(['persistent-session'])
    }
  })

  it('**同 cohort 的非成员一条都没被带出来** —— read+cookie+browser 里只放行试点成员、存到本机的四条和点点的停止生成', () => {
    const cohort = snapshot.commands
      .filter((c) => c.access === 'read' && c.strategy === 'cookie' && c.browser === true)
      .map((c) => c.command)
    // 先证明这个 cohort 确实远大于试点,否则下面的断言可能在一个只有八条的集合上空转
    expect(cohort.length).toBeGreaterThan(400)
    const runnable = cohort.filter((k) => {
      const d = decisions.get(k)
      return d.state === 'ready' || d.state === 'acknowledgement-required'
    })
    // xiaohongshu-dot/stop 在 opencli 层记成 read(为了不被 chat 的写租约挡住),走的是 browser-dot-chat 分组;
    // 两条下载和导出书签 / 点赞是 read+cookie,走 browser-local-save;twitter/followers、notifications 是 intercept,
    // bilibili/favorite 在 manifest 里标的是 write,这三条不在这个 cohort。
    const outside = ['twitter/followers', 'twitter/notifications', 'bilibili/favorite']
    expect(runnable.sort()).toEqual([...PILOT.filter((k) => !outside.includes(k)), ...BROWSER_LOCAL_SAVE, 'xiaohongshu-dot/stop'].sort())
  })

  it.each([
    ['xiaohongshu/creator-stats', 'read+cookie 同站非成员'],
    ['xiaohongshu/user', 'read+cookie 同站非成员'],
    ['xiaohongshu/download', 'read+cookie 同站非成员(会写本地文件)'],
    ['12306/orders', 'read+cookie 他站非成员'],
  ])('%s(%s)保持 unknown/no-tier', (key) => {
    const d = decisions.get(key)
    expect(d, `${key} 不在判决表里`).toBeDefined()
    expect(d.state).toBe('unknown')
    expect(d.reasonCode).toBe('no-tier')
  })

  it.each([
    ['xiaohongshu/login', 'login(write+cookie)'],
    ['12306/login', 'login(write+cookie)'],
    ['antigravity/cookies', 'ui'],
    ['36kr/article', 'intercept'],
    ['zhihu/download', 'download'],
    ['xiaohongshu/follow', '三站以外的写操作'],
  ])('%s(%s)继续被拒', (key) => {
    const d = decisions.get(key)
    expect(d, `${key} 不在判决表里`).toBeDefined()
    expect(['denied', 'unknown'], key).toContain(d.state)
    expect(d.state === 'ready' || d.state === 'acknowledgement-required').toBe(false)
  })
})

// ——— 通过前 7 步才 ready ——————————————————————————————————————————————
// 2026-10-29 起运行前不再确认:通过显式 deny、tier、审定完整性、审定未过期、unknown、阈值之后一律 ready,
// 与 authorities / exposure / residues 无关。这一组守的是「ready 不会绕过前 7 步」:
// 任何一步没过,都还是 denied/unknown,不会因为取消确认而被放行。
describe('一律 ready 不绕过前 7 步(试点命令,注入夹具)', () => {
  const KEY = 'xiaohongshu/feed'
  const baseRecord = REVIEWED_RECORDS.get(KEY)
  const recordWith = (patch) => new Map([[KEY, {
    reviewedAgainst: baseRecord.reviewedAgainst,
    reviewedCarry: baseRecord.reviewedCarry,
    metadata: { ...baseRecord.metadata, ...patch },
  }]])
  const decide = ({ records, patch = (c) => c, version = snapshot.opencliVersion } = {}) => byKey(buildPolicyDecisions(
    { ...snapshot, opencliVersion: version, commands: snapshot.commands.map(patch) },
    records ? { records } : undefined,
  )).get(KEY)

  it('夹具本身走得到 tier-evaluation 的 ready', () => {
    expect(decide()).toMatchObject({ state: 'ready', decisionSource: 'tier-evaluation' })
  })

  it.each([
    ['browser-profile + personal + persistent-session', { exposure: 'personal', residues: ['persistent-session'] }],
    ['public-network 且 public', { authorities: ['public-network'], exposure: 'public' }],
    ['credentialFlow=none', { credentialFlow: 'none' }],
  ])('通过前 7 步的记录(%s)→ ready', (_name, patch) => {
    expect(decide({ records: recordWith(patch) })).toMatchObject({ state: 'ready', decisionSource: 'tier-evaluation' })
  })

  it('没有审定记录 / 记录不完整 → unknown/metadata-missing(第 4 步)', () => {
    expect(decide({ records: new Map() })).toMatchObject({ state: 'unknown', reasonCode: 'metadata-missing' })
    const half = new Map([[KEY, { reviewedAgainst: baseRecord.reviewedAgainst, metadata: { executionPath: 'browser-bridge' } }]])
    expect(decide({ records: half })).toMatchObject({ state: 'unknown', reasonCode: 'metadata-missing' })
  })

  it('审定过期 → unknown/review-stale(第 5 步):同版本和换版本、参数和 domain 变了都是', () => {
    const addArg = (c) => (c.command === KEY ? { ...c, args: [...c.args, { name: 'extra', type: 'str' }] } : c)
    const moveDomain = (c) => (c.command === KEY ? { ...c, domain: 'evil.example' } : c)
    expect(decide({ patch: addArg })).toMatchObject({ state: 'unknown', reasonCode: 'review-stale' })
    expect(decide({ patch: addArg, version: '2.0.2' })).toMatchObject({ state: 'unknown', reasonCode: 'review-stale' })
    expect(decide({ patch: moveDomain, version: '2.0.2' })).toMatchObject({ state: 'unknown', reasonCode: 'review-stale' })
  })

  it('exposure / residues 记为 unknown → unknown(第 6 步)', () => {
    expect(decide({ records: recordWith({ exposure: 'unknown' }) })).toMatchObject({ state: 'unknown', reasonCode: 'exposure-unknown' })
    expect(decide({ records: recordWith({ residues: 'unknown' }) })).toMatchObject({ state: 'unknown', reasonCode: 'residue-unknown' })
  })

  it.each([
    ['effects 非空', { effects: ['remote-write'] }],
    ['exposure=secret', { exposure: 'secret' }],
    ['residues 含 temp-file', { residues: ['temp-file'] }],
    ['credentialFlow=produce', { credentialFlow: 'produce' }],
    ['authorities 越界', { authorities: ['live-local-app'] }],
  ])('超出 tier 阈值(%s)→ denied/tier-threshold(第 7 步)', (_name, patch) => {
    expect(decide({ records: recordWith(patch) })).toMatchObject({ state: 'denied', reasonCode: 'tier-threshold' })
  })

  it('不在任何 tier 里 → unknown/no-tier(第 3 步)', () => {
    expect(decisions.get('xiaohongshu/creator-stats')).toMatchObject({ state: 'unknown', reasonCode: 'no-tier' })
  })

  it('local-direct 里读本地文件、personal 的命令同样直接 ready', () => {
    const host = 'trae-solo/state-get'
    const hostCommand = snapshot.commands.find((c) => c.command === host)
    const records = new Map([[host, {
      reviewedAgainst: reviewShapeHash(hostCommand, snapshot.opencliVersion),
      metadata: { executionPath: 'direct-node', authorities: ['ambient-local-files'], exposure: 'personal', effects: [], credentialFlow: 'none', residues: [] },
    }]])
    const d = byKey(buildPolicyDecisions(snapshot, { records })).get(host)
    expect(d).toMatchObject({ state: 'ready', decisionSource: 'tier-evaluation' })
    expect(d.metadata.authorities).toEqual(['ambient-local-files'])
  })
})

// ——— X / YouTube / B站全部开放(2026-12-02) ——————————————————————————————————
// 三站每条命令都进了一个显式分组:读取并入 browser-cookie-read-pilot,登录并入 browser-account-switch,
// 写操作进 browser-site-write,存到本机进 browser-local-save。
describe('X / YouTube / B站', () => {
  const SITES = ['twitter', 'youtube', 'bilibili']
  const THREE_SITES = snapshot.commands.filter((c) => SITES.includes(c.site)).map((c) => c.command)

  it('打包快照里三站的命令有八十多条(下面的逐条用例不是在空集上平凡成立)', () => {
    expect(THREE_SITES.length).toBeGreaterThan(80)
  })

  it.each(THREE_SITES)('%s ready', (key) => {
    const d = decisions.get(key)
    expect(d.state).toBe('ready')
    expect(d.metadata.executionPath).toBe('browser-bridge')
    expect(d.metadata.authorities).toContain('browser-profile')
  })

  it.each([...BROWSER_SITE_WRITE].filter((key) => decisions.has(key)))('%s 写站点:effects 只有 remote-write', (key) => {
    expect(decisions.get(key).metadata.effects).toEqual(['remote-write'])
  })

  it.each([...BROWSER_LOCAL_SAVE])('%s 存到本机:effects 只有 local-file-write', (key) => {
    expect(decisions.get(key).metadata.effects).toEqual(['local-file-write'])
  })

  it('读用户指定本地文件的,只有发帖 / 回复 / 引用(上传图片)、导出书签 / 点赞(断点续读文件)和报销单', () => {
    const localInput = [...decisions.values()]
      .filter((d) => d.metadata?.authorities.includes('explicit-local-input'))
      .map((d) => d.commandKey)
    expect(localInput.sort()).toEqual([
      'mercury/reimbursement-plan', 'twitter/bookmarks', 'twitter/likes', 'twitter/post', 'twitter/quote', 'twitter/reply',
    ])
  })

  it('三站的登录命令和切换账号一样:输出账号名,先读现有登录态再等用户登录', () => {
    for (const key of ['twitter/login', 'youtube/login', 'bilibili/login']) {
      expect(decisions.get(key).metadata, key)
        .toMatchObject({ exposure: 'personal', credentialFlow: 'both', residues: ['persistent-session'] })
    }
  })

  it('三站以外放行的写命令仍只有点点、问小红书点点和小红书切换账号', () => {
    const writes = snapshot.commands
      .filter((c) => c.access === 'write' && !SITES.includes(c.site) && decisions.get(c.command).state === 'ready')
      .map((c) => c.command)
    expect(writes.sort()).toEqual(['xiaohongshu-dot/chat', 'xiaohongshu/ask', 'xiaohongshu/switch-account'])
  })
})
