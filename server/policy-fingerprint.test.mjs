// @vitest-environment node
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { reviewShapeHash, decisionFingerprint, canonicalJson, POLICY_SCHEMA_VERSION } from './policy-fingerprint.mjs'
import { REVIEWED_RECORDS } from './policy-metadata.mjs'

const snapshot = JSON.parse(readFileSync(resolve('public/catalog.snapshot.json'), 'utf8').replace(/^﻿/, ''))
const find = (key) => snapshot.commands.find((c) => c.command === key)
const V = snapshot.opencliVersion
const later = JSON.parse(readFileSync(resolve('server/policy-review-shapes.json'), 'utf8'))

describe('reviewShapeHash', () => {
  it('同一命令稳定,不同命令不同', () => {
    const a = reviewShapeHash(find('trae-cn/setup'), V)
    expect(reviewShapeHash(find('trae-cn/setup'), V)).toBe(a)
    expect(reviewShapeHash(find('mercury/reimbursement-plan'), V)).not.toBe(a)
  })

  it('opencli 版本变化 → 审定失效', () => {
    const cmd = find('trae-cn/setup')
    expect(reviewShapeHash(cmd, '1.8.7')).not.toBe(reviewShapeHash(cmd, V))
  })

  it('展示性字段变化不进哈希', () => {
    const cmd = find('antigravity/recent-paths')
    const base = reviewShapeHash(cmd, V)
    for (const field of ['description', 'example', 'aliases']) {
      expect(reviewShapeHash({ ...cmd, [field]: 'CHANGED' }, V), `${field} 不该进哈希`).toBe(base)
    }
  })

  it('每个行为字段变化都改变哈希', () => {
    const cmd = find('antigravity/recent-paths')
    const base = reviewShapeHash(cmd, V)
    const mutations = {
      access: 'write', strategy: 'public', browser: true, siteSession: 'persistent',
      modulePath: 'other.js', domain: 'evil.example', navigateBefore: true,
      defaultWindowMode: 'headless', defaultFormat: 'yaml', type: 'other',
      columns: ['x'],
    }
    for (const [field, value] of Object.entries(mutations)) {
      expect(reviewShapeHash({ ...cmd, [field]: value }, V), `${field} 必须进哈希`).not.toBe(base)
    }
  })

  // **一个字段一条用例**,不要塞进 for 循环。
  // 教训(T1 同形复发):循环里第一条 expect 失败即抛异常,后面的字段**根本不会被执行**——
  // 于是「实现漏哈希了某字段」和「测试压根没跑到该字段」在输出上长得一模一样。
  // 每道守卫必须各自可见、各自能红。
  it.each([
    ['name', { name: 'x' }],
    ['type', { type: 'str' }],
    ['required', { required: true }],
    ['valueRequired', { valueRequired: true }],   // 原值是 false,必须翻成 true 才是真变异
    ['default', { default: 99 }],                 // 原值 20;经 appStore 播种 values 间接改变 argv
    ['choices', { choices: ['a'] }],              // 原值 []
  ])('arg 字段 %s 改变 reviewShapeHash', (_field, over) => {
    const cmd = find('antigravity/recent-paths')
    const base = reviewShapeHash(cmd, V)
    const patched = { ...cmd, args: [{ ...cmd.args[0], ...over }] }
    // 先证明这确实是一次真变异:改后的值必须与原值不同,否则这条用例什么也没测
    const [key] = Object.keys(over)
    expect(JSON.stringify(patched.args[0][key]))
      .not.toBe(JSON.stringify(cmd.args[0][key]))
    expect(reviewShapeHash(patched, V)).not.toBe(base)
  })

  it('help 是纯展示,不改变 reviewShapeHash', () => {
    const cmd = find('antigravity/recent-paths')
    const base = reviewShapeHash(cmd, V)
    expect(reviewShapeHash({ ...cmd, args: [{ ...cmd.args[0], help: 'CHANGED' }] }, V)).toBe(base)
  })

  it('位置参数顺序是语义;flag 顺序不是', () => {
    const cmd = {
      command: 'x/y', access: 'read', strategy: 'local', browser: false, columns: [],
      args: [
        { name: 'p1', positional: true }, { name: 'p2', positional: true },
        { name: 'f1' }, { name: 'f2' },
      ],
    }
    const swapPositional = { ...cmd, args: [cmd.args[1], cmd.args[0], cmd.args[2], cmd.args[3]] }
    const swapFlags = { ...cmd, args: [cmd.args[0], cmd.args[1], cmd.args[3], cmd.args[2]] }
    expect(reviewShapeHash(swapPositional, V)).not.toBe(reviewShapeHash(cmd, V))
    expect(reviewShapeHash(swapFlags, V)).toBe(reviewShapeHash(cmd, V))
  })

  // 上面那条只验证了"同一个桶内两个 arg 换序"。这条补的是另一半:**单个 arg 的
  // positional 从 false 翻到 true 导致它换桶**(从 flagArgs 挪到 positionalArgs)。
  // 功能本身一直是对的(桶分流承载了这个语义),这里补的是曾经存在、后来在
  // for 循环改 it.each 时静默丢失、也没有等价替代的测试覆盖。
  it('单个 arg 的 positional 从 false 翻到 true 导致换桶,reviewShapeHash 必变', () => {
    const cmd = find('antigravity/recent-paths')
    const base = reviewShapeHash(cmd, V)
    // 先证明这确实是一次真翻转:fixture 里的原值是 false
    expect(cmd.args[0].positional).toBe(false)
    const patched = { ...cmd, args: [{ ...cmd.args[0], positional: true }] }
    expect(reviewShapeHash(patched, V)).not.toBe(base)
  })

  it('审定记录的 reviewedAgainst 已回填为真实哈希(打包快照没有的命令按 policy-review-shapes.json 记下的版本算)', () => {
    for (const [key, record] of REVIEWED_RECORDS) {
      const expected = find(key)
        ? reviewShapeHash(find(key), V)
        : reviewShapeHash(later.commands.find((c) => c.command === key), later.opencliVersion)
      expect(record.reviewedAgainst, `${key} 未回填`).toBe(expected)
    }
  })

  // 审定形状文件只补打包快照没有的命令:同名命令一律以打包快照为准,写进来也不会被读到。
  it('policy-review-shapes.json 只放打包快照里没有的命令,且每条都有审定记录', () => {
    expect(later.opencliVersion).not.toBe(V)
    for (const command of later.commands) {
      expect(find(command.command), command.command).toBeUndefined()
      expect(REVIEWED_RECORDS.has(command.command), command.command).toBe(true)
    }
  })
})

describe('decisionFingerprint', () => {
  it('metadata 变化 → 确认失效;相同输入两次独立调用结果一致(纯函数,按值不按引用)', () => {
    const base = { policySchemaVersion: 1, reviewShapeHash: 'S', metadata: { exposure: 'public' }, matchedDenyRule: null }
    expect(decisionFingerprint({ ...base, metadata: { exposure: 'personal' } })).not.toBe(decisionFingerprint(base))
    // 注意实际验证边界:这条只证明"同一份数据,两次独立构造的对象字面量"产出同一指纹
    // (纯函数、按值不按引用比较),不是"改了另一个命令的 deny 规则,这条命令的指纹不受影响"——
    // 后者才是真正的跨命令隔离,本用例并未构造第二条 deny 规则去验证它。
    // 隔离性目前靠函数签名保证:decisionFingerprint 只接受单命令的 matchedDenyRule 标量,
    // 没有全局登记表入口,不存在"读到别的命令 deny"的通路——但这是签名保证,不是本用例验证的。
    // 真正的跨命令隔离测试要等 Task 4 接线、且 overrides 里有第二条 deny 规则时才能有效构造。
    expect(decisionFingerprint({ ...base })).toBe(decisionFingerprint(base))
  })

  // spec §3.1 把 authorities/effects/residues 定义为**集合**,§4.3 第 8 步明写「按值比较,
  // 非引用/非顺序」。一个字段一条用例(同 argProjection 的 it.each 惯例),避免一条内的
  // 前一个字段失败掩盖后一个字段从未被真正跑到。
  it.each([
    ['authorities', ['public-network', 'explicit-local-input'], ['explicit-local-input', 'public-network']],
    ['effects', ['local-file-write', 'remote-write'], ['remote-write', 'local-file-write']],
    ['residues', ['temp-file', 'persistent-session'], ['persistent-session', 'temp-file']],
  ])('metadata.%s 是集合,书写顺序不影响 decisionFingerprint', (field, orderA, orderB) => {
    // 先证明这确实是"同一集合、仅字面量顺序不同",不是碰巧两次都没测出差异
    expect([...orderA].sort()).toEqual([...orderB].sort())
    expect(JSON.stringify(orderA)).not.toBe(JSON.stringify(orderB))
    const a = { policySchemaVersion: 1, reviewShapeHash: 'S', matchedDenyRule: null,
      metadata: { exposure: 'public', [field]: orderA } }
    const b = { policySchemaVersion: 1, reviewShapeHash: 'S', matchedDenyRule: null,
      metadata: { exposure: 'public', [field]: orderB } }
    expect(decisionFingerprint(a)).toBe(decisionFingerprint(b))
  })

  it('residues 可能是字符串 "unknown" 而非数组 —— 归一化须原样透传,不得被当数组展开排序', () => {
    const metadata = { exposure: 'public', residues: 'unknown' }
    const base = { policySchemaVersion: 1, reviewShapeHash: 'S', matchedDenyRule: null, metadata }
    expect(() => decisionFingerprint(base)).not.toThrow()
    // 直接对照"手工构造的期望值"(用未经归一化的原始 metadata 直接算 canonicalJson),
    // 而不是"两次独立调用互相比较"——后者抓不住这类 bug:若归一化误用
    // `[...value].sort()` 漏了 Array.isArray 判断,字符串会被展开成字符数组再排序
    // ('unknown' → ['k','n','n','n','o','u','w']),不抛错、且两次调用结果依然彼此相等
    // (都被同样地腐化),纯粹"比较两次调用"抓不到;必须对照真正的期望值才能揭穿。
    const expected = createHash('sha256').update(canonicalJson({
      policySchemaVersion: 1, reviewShapeHash: 'S', metadata, matchedDenyRule: null,
    })).digest('hex')
    expect(decisionFingerprint(base)).toBe(expected)
  })

  // 上面那条的「手工期望值」是**用 `canonicalJson` 自己算的** —— 它对 `canonicalJson`
  // 的任何改动都自洽,抓不到漂移。本仓已有三个消费方(reviewShapeHash / decisionFingerprint
  // / Task 5 的 revision),改动它的动机只会变多,所以照 Task 3「固定源身份」那条的做法
  // 补一组**写死字面量**:值变了这里必须有人手动改,并解释为什么。
  //
  // 冻结值随 opencliVersion 整组变化:reviewShapeHash 含 opencliVersion(spec §4.1.2),
  // 每次升级 opencli 都要整组重算,代价是已保存的 acknowledgement 作废一次(409 fingerprint-stale)。
  // 重算前先用旧版本的 shape 复现旧冻结值,确认 canonicalJson 本身没漂。
  //
  // 漂移的后果:fingerprint 全变 → 用户已保存的 acknowledgement 被**无声**作废,
  // 全部需确认的命令重新弹窗。按 I-P5 它不是安全边界(acknowledgement 本就不是安全授权),
  // 但「无声」这一点本身要治。
  it('全部人工记录的 decisionFingerprint 冻结值(挡住 canonicalJson 的无声漂移)', () => {
    const frozen = new Map([
      ['trae-cn/setup', '3b6267e9c77868fd7b7b7b47f655c3f1a6fc58bfac04bf65cb62f0ddb9debd72'],
      ['mercury/reimbursement-plan', '3539d68bac77006fdb696428eb87e84179902ab0f7f5373f507dfe7262988b10'],
      ['antigravity/recent-paths', '77b620beb544611d6a2fb7f97010a0c09505c9a16b93745a5f1e5d48884bfa5d'],
      // browser-cookie-read-pilot 十五条(审定见 docs/specs/2026-07-30-browser-cookie-read-pilot-review.md)
      ['xiaohongshu/whoami', 'a17a9ff96a222277662329418aba0e8ce0c547e7ea859d30ff8871fa93ae488c'],
      ['xiaohongshu/feed', '79c1582eb9e8c9f3838da803cefd3ceca3c21f965d83f4667b15bfd92540c677'],
      ['xiaohongshu/saved', 'edc77cb3ea323c3700c938e961387ce64412a1acaddbb3bca235770c5e477c82'],
      ['xiaohongshu/collections', '86db268efe6a2d33880ab34ba234f4baed6cd16cc253cb14f1a6ccfd4e0727f7'],
      ['xiaohongshu/liked', '13aa70bb578822950e62ae179494af16955d9bbb42029c99bcdc84677222f3c2'],
      ['xiaohongshu/search', 'b9881d442dc6cbe625beabba8cfe783168b55b3438fc3c63e1e9a4e3910c1dea'],
      ['xiaohongshu/user-posts', '237711b5d210ee3119706cd67f058252328ef4e9a0dc5b697e1ef0bb2dc6d713'],
      ['xiaohongshu/note', '08c36d5238927b92123bfe3586416713dc6443668be8f8fc1285867d35681680'],
      ['xiaohongshu/comments', '6a27e6840bb1d864e057a9baaf524f0311e94de0bc8c9c655ce44be0d9034ac7'],
      ['bilibili/whoami', '04d7346d24ccd1004d75c40dc15a5a9efbba8ded13278a55343c3e329487692c'],
      ['bilibili/hot', 'a6bc803de2ab2b149cf565e84531e6757f91de3be5998747c97c4f3a90dbb191'],
      ['twitter/whoami', 'aee2d171333eb29fc5b5d8e381f59f434505b9cda6e8639c182d46eec9ba1b49'],
      ['twitter/timeline', '941d5b951e3d29dc3bb99e128191372fc28ca5f10e10149734004e7fdbf53430'],
      ['youtube/whoami', '9ba8a51c5ea84d624b8f77cc54279e82305fec8ef95cf640c8013e461316eb44'],
      ['youtube/subscriptions', 'c18ad0f50381a177a35da43cc560658b799698d7b3798c4a77f52cde8ed28224'],
      // browser-account-switch 四条(爪爪原生 switch-account)
      ['xiaohongshu/switch-account', '04d7b1e2fd20822f4a5a3d22fe611a3e57f0f4f87bb3619ae7c9307614ebc39b'],
      ['bilibili/switch-account', '73977712bf5c2db68160a2278165a2475b5ff756f5cc7100f85bb92780fc7563'],
      ['twitter/switch-account', 'dac3a5565da1e9c303ac93e33fae56e08f5b57f605c249c9b5ecbd1423005df2'],
      ['youtube/switch-account', 'afb9be5dc5aa4d15922a2ddf6858a10145bcfa8400b7621ac68d92d3079abfdb'],
      // browser-dot-chat 三条(爪爪原生点点对话、停止生成,和按账号选站的问小红书点点)
      ['xiaohongshu-dot/chat', 'fc8de1230c4e5c3f07cf7df78be15b0ab3958a92b70ae9a185cdc54d29d0727e'],
      ['xiaohongshu-dot/stop', '964597386b54724b05812f3261785eff133265a0bbc50bdc94f363bf6d775dca'],
      ['xiaohongshu/ask', '89e1d1b4abf64e4056e876acf19e60f6d0d12221564dbf045ab9be8da235870a'],
      // X / YouTube / B站的其余读取命令(并入 browser-cookie-read-pilot)
      ['twitter/article', '6d57726e2b014d9bffe734b4cffafb84080af3e161174d9523ab068375e1aa31'],
      ['twitter/bookmark-folder', '20bd84fc48b35fd285d8523df56060f3b562c175c463f94d664d35c127d34cc9'],
      ['twitter/bookmark-folders', 'ee4471d988dd0f9dfc2c3a4449f7f736dd9d5efc425eda9d728e392112c3f386'],
      ['twitter/collection', '7c94aa3cb6c6e90f3a72df0dea26986a4e7b0e8fa86dc6a62f119b33d315e624'],
      ['twitter/device-follow', '0bedc451c8f23c6cd2ea1a505a8e98643d1c846ab9ab20d15f700578ff8b9950'],
      ['twitter/followers', 'f9cfeac390b086a5268d2d00d451f0e44c16454847d0ff904e7df713b6020dc0'],
      ['twitter/following', '25eb50422455b44597194703d24eb17596c0cbfe5e23a7a7a2ef7c775797ad48'],
      ['twitter/list-members', '60554e07dbf779803fe93e47c8ad9a168739c0929287a85ed86a425be7f0a798'],
      ['twitter/list-tweets', 'd26bc5b05aabe94e8e2a93979223a32e06ae63733f4872d919326513aa00997c'],
      ['twitter/lists', '2aad923d61a50295201f6b80edce9602459ec5825739234637461f6cc531ef81'],
      ['twitter/notifications', '19bd2150e985da3b259f1ebe5e6c160017d39b9e20018ca318a86c4a8088a571'],
      ['twitter/profile', '47f91fc40c5bef2091c319850e09fc4832d88726b3f7659b28a4253e0cd4aef9'],
      ['twitter/search', '1f3171e3642f84acf686200a86f5829e17f24c913c142daf3c760e53a3946862'],
      ['twitter/thread', '0b9712c9e28df5f19fde1570884d2cd997282fee8083146168c8f2de5d90b711'],
      ['twitter/trending', '9a3ee82643b291060cb410a870e5afd8a0f4f0e6ed50cce358f4ca09c3f59bed'],
      ['twitter/tweets', '18ba3dd71ed17adac9f6602dd2210aa20dc15599d3e7fc3e5577107503fe6936'],
      ['youtube/channel', 'c351c56131dc8dbef83be31bcdb397d8a0c26c2b196c324a7bf141822941cfc2'],
      ['youtube/comments', 'fbcf3dffe3d26b7da4a5b3619269c65538d05d655e66b288c4fe412feb82881e'],
      ['youtube/feed', '2c1e635b8d1ed644c3bc2929b83490a79d0dd2e8c870ae38c5eb001942fd0b8a'],
      ['youtube/history', '19b291c288f6ef294fb744302ec6628cb56332a6b7c06d25efba9b48fd82b970'],
      ['youtube/playlist', 'efa3c6793ac60a0c2ea9df7a84367127e93c35f53264fcfe162989ba0f98d46b'],
      ['youtube/search', 'f62c460fd161e48bf06b7c40d9b4d2a96ce9aba27331ccaf5ac06b586714ce9c'],
      ['youtube/transcript', 'ba92cac4aaed3a5eeb096802a4a1792b4eca208da0a1b475639583ca29156921'],
      ['youtube/video', '259387fa1747c70b413bce97413c9f376fc3c6360c6ae34927118f3c15d0d276'],
      ['youtube/watch-later', 'd9f0877b5973916f8832a584dc9f665f7555b4d9e5c195a43114a2dc54bd535b'],
      ['bilibili/comments', '10f19670078be8828d4c2396b3bf928ea78e25497305caf5292794a968fc5211'],
      ['bilibili/creator-stats', '0494a9f3911361adcb4977ae69b427f7459c738e53edfcf1233e37906fdd586a'],
      ['bilibili/dynamic', '3a1dde284c717cf533b08d1a90c1a4a7c87dc6130bcab59d693b05b5d44c204d'],
      ['bilibili/favorite', 'c95935686c3ca86c903799d7b81cc54cdf34412d35001b5d0c551317d3bbd469'],
      ['bilibili/feed', 'c00d475def98e9dd2b5969f8a550aaafcd554a842b1dfee074bd0280f96fe980'],
      ['bilibili/feed-detail', 'c7607bf7314cbba3d3774a61da5308995a66b0c444b71e13b102c6256f6d0add'],
      ['bilibili/following', '256311446b4ef10987e9c31003d031e5e8a473df1f68d86eabf39ab70aef1469'],
      ['bilibili/history', '8a65f66cb972d1ab7cbb0f097a924dfed233aab54263d0a9f4ddc9f512ea3cd5'],
      ['bilibili/me', '048e1d8717d9d4c344ba9e7284cc18e828ad8fcae81be3adc34cfd0a3ed28a7f'],
      ['bilibili/ranking', '59abb9d34bbe51ae1db483cd71763762e224457b05079e3baaa62158b54e43a6'],
      ['bilibili/search', '31093bc618c1af9fc3e2fb7e465b06cf18ad61ed9bcf0cf25bf00ed0e04cdf65'],
      ['bilibili/subtitle', '39bc26414a6e75e7d9cece5fd96231fe45d63488b0f6125f83757dafe234d07b'],
      ['bilibili/summary', 'ee7b44f741a6862dec9801f6303ee3c2f8c85a6faab331ae0ad8cd65119cac24'],
      ['bilibili/user-videos', 'cf3c95a3bf3afa39d60c4da05b2136872df718e6d6ca6f08b4e1180c90e80d47'],
      ['bilibili/video', '2b2e3d400ee72a9c56d161caece6d01ed2cd9a321cb21d012c15b6eb5aa76c58'],
      // Google 趋势查询(并入 browser-cookie-read-pilot)
      ['google-trends/explore', 'd2bc82b0201fcc1d911e9aca5778c189b21d3562227b4b307fe46af233935cbc'],
      // X / YouTube / B站的登录命令(并入 browser-account-switch)
      ['twitter/login', 'b34cdf10b29727de1885373f20db61c81f0afcfbcd1072a785bd9a91ed259bca'],
      ['youtube/login', '44ab195f060112b6cbbf7e0f2870e2bec28eb4aa1f4352373cbebd993c487332'],
      ['bilibili/login', '1105599834f5ab0e0683f83062cdea77cee2142cf5df6f5118b3183c8aeaaede'],
      // browser-site-write:X / YouTube / B站的写操作
      ['twitter/accept', '3200d075a0e3e0b50363791576df6d38c06c43eb2d0ffcf6836036d95f0ef731'],
      ['twitter/block', 'dc53058d6b8026792d9dfe78a043de17a491d24e64539935a8fefada5b5abbb1'],
      ['twitter/bookmark', '11686265f07ce200989783c240cba67e7cf0f755f89deb536beb02d24881a8bd'],
      ['twitter/delete', '7fed1b6e9b242ce745f0e754f233516fec3874bd2ec1af5000d1c6d4b332f69d'],
      ['twitter/follow', '476f2fe35fa02ef525ab8dd268d673a7cd02507d878eb1409de452a12c1a5d29'],
      ['twitter/follow-batch', '37c4af45a2ea81a7c3b609539ccc9f9615e703152d7ccc07764b402a08b32fb3'],
      ['twitter/hide-reply', '6eecb263a4060dce676f37c3b5f410b2ad81eed58da16199bc12c5ee13b25ec7'],
      ['twitter/like', '9cf360a1abe5e8fdb9e564e1d1126ba2ad2cd6ea3b33fb335c0c18adbe4412b6'],
      ['twitter/list-add', '69ddb75e0e97d47d5d308d93560712828b738e4bcf017bee2e585557ab6a78d0'],
      ['twitter/list-add-batch', '02489b71db1e4dd342fc3fa55a6ab969953013d934255c1f153b2688cce9f2f2'],
      ['twitter/list-create', '6fcca80b25c3e451294e9fdad78a9c619e27b14c8800f1f4944395e3ff70c12b'],
      ['twitter/list-delete', '43237c6c1353760e92d0c2643a2c61a20c455342552d1d1d1550d553c8f4fabd'],
      ['twitter/list-remove', '20903d0206578dc20b82427bdbc19742a61fddd3bd1ce25ff0876f4d215659a3'],
      ['twitter/list-remove-batch', 'db95465d0a57c04293cd62992f59469c836bf05e757ae3bff9bf060c519fd8ad'],
      ['twitter/mute-word', '1ecb413d5713104e7fa6cd69fef7dda2eade4863c5a1bff70625189f670d77e3'],
      ['twitter/post', 'fff1ddaffcae6ac4d3fc68d7684f48e4cd5b7f2c06ef294314c8ee0b7993c4e7'],
      ['twitter/quote', '69475bb134d390dd10206f16bafbc377f01149ed408b7ffc3126a180d20e3290'],
      ['twitter/reply', 'aac2c5a4228dd4a88ec974d733cb116b6b1c07477256443b437c097c9f946930'],
      ['twitter/reply-dm', '178e5224a565802d24ab8463a70a4bb379b2acf639655ffbe6c030f222a821df'],
      ['twitter/retweet', 'f4152bcffcf353c8604034582be821b35e26a76e345665301271e06d39b54c58'],
      ['twitter/unblock', '5b904e118de0302753b8bde91c9a728c312f247fc051dd35fcdf53a7f4036aaf'],
      ['twitter/unbookmark', 'af26561de5aa3b33c75212da850232004d46b8108237bc436c52e003e7bed26a'],
      ['twitter/unfollow', 'd85998917b47c7f2b588df399bf6721033be1d41a34260d6208901e7747a0a57'],
      ['twitter/unlike', 'f2698657776922be314265a264ec98f6cdf5293fd49dbca143269809b64bdeb5'],
      ['twitter/unretweet', 'af3669ff53713bdd11fd511af20a71af7ceb55e05db16263cbff5de5b1df7cce'],
      ['youtube/comment', 'b3159227d601b0b6b53376a027e731b244d9123476406f8eb5a0fec69fc968dd'],
      ['youtube/like', '8463a5d30fa466f205252c12bb1a44218917bc397fdaf89a7af08513003952ac'],
      ['youtube/subscribe', '286ed341eaa81f881b39714133eb68003a9375d2725d5ac2498e67f5856045c1'],
      ['youtube/unlike', 'cdf4d70aea02cb4916d13bc82be238bf5d6c5c22f70b06a0abf5e56dfd2cd1c1'],
      ['youtube/unsubscribe', '08c9c00b6def7fbd72fb79b6995c568bbc551fd9a0957e6a9fe2507a40ac2775'],
      ['bilibili/comment', '654a8033829ffc267b3dd6d6c368181784c87fac05c66bf0d0baaa88566d1b15'],
      ['bilibili/follow', 'b8d73bc131a70cdc97691d3b54f3f5a51d2207cfb1b00c7c389ca7acbd60e01c'],
      ['bilibili/unfollow', 'ef017cfbef5591289f8c2a33d56a88c6b7fb08a557b31f96d75c8d4bb2460dde'],
      // browser-local-save:下载、导出书签和点赞
      ['twitter/bookmarks', '7d93f5216d61243884b472a9228b4674ca7e40a6c1e13165dda0d23d4849125f'],
      ['twitter/likes', '6ce44f4be676374539f9d31e74de9dcafcd2184e60967d226dea891e1952ad6b'],
      ['twitter/download', 'ca938b09f332af550fc8ff1d94b9bfe5b5090fb8ee0ac94bf3ec9815183bf23f'],
      ['bilibili/download', '2e8f5797ea58bd8411b950aa24c5dcaee5bd54ade8c19092ade3ebe8cb0a7542'],
    ])
    // 先证明冻结集就是 REVIEWED_RECORDS 的全部,否则将来再加记录时,
    // 这个冻结集会**静默地只覆盖一部分**。
    expect([...REVIEWED_RECORDS.keys()].sort()).toEqual([...frozen.keys()].sort())
    for (const [key, record] of REVIEWED_RECORDS) {
      expect(decisionFingerprint({
        policySchemaVersion: POLICY_SCHEMA_VERSION,
        reviewShapeHash: record.reviewedAgainst,
        metadata: record.metadata,
        matchedDenyRule: null,
      }), key).toBe(frozen.get(key))
    }
  })
})

describe('canonicalJson', () => {
  it('对象键顺序不影响结果,数组顺序影响', () => {
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }))
    expect(canonicalJson([1, 2])).not.toBe(canonicalJson([2, 1]))
  })
})
