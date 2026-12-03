// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHostServer } from './host-server.mjs'
import { createAgentHistoryStore, agentHistoryProblem } from './agent-history-store.mjs'

const origin = 'http://127.0.0.1:5173'

function history(question = '面试前要准备什么') {
  return {
    version: 1,
    conversations: [{
      id: 'c1', title: question, createdAt: 1, updatedAt: 2,
      materials: [{ jobId: 'job-1', title: '8个面试tips', url: 'https://www.xiaohongshu.com/explore/1', parser: 'dot', state: 'ready' }],
      turns: [{ id: 't1', question, answer: '先准备自我介绍 [1]', state: 'done', step: '', materials: [], costCny: 0.02, error: '', startedAt: 1 }],
    }],
  }
}

let dir
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'pc-agent-history-test-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

describe('爪爪对话记录文件存储', () => {
  it('写入后读回同一份,当天第二次写入前留一份备份', async () => {
    const store = createAgentHistoryStore({ dir, now: () => new Date(2026, 11, 3, 9) })
    expect(await store.read()).toEqual({ exists: false, history: null, savedAt: null })
    await store.write(history('第一问'))
    await store.write(history('第二问'))
    expect(await store.read()).toMatchObject({ exists: true, history: history('第二问') })
    expect(readdirSync(dir).sort()).toEqual(['history.json', 'history.json.bak-20261203'])
    expect(JSON.parse(readFileSync(join(dir, 'history.json.bak-20261203'), 'utf8'))).toEqual(history('第一问'))
  })

  it('结构不合格的记录被拒绝,磁盘上的旧文件不动', async () => {
    const store = createAgentHistoryStore({ dir })
    await store.write(history())
    await expect(store.write({ version: 1, conversations: [{ id: 'c1' }] }))
      .rejects.toMatchObject({ statusCode: 400, reasonCode: 'agent-history-invalid' })
    expect(JSON.parse(readFileSync(join(dir, 'history.json'), 'utf8'))).toEqual(history())
  })

  it('agentHistoryProblem 只看顶层和每个对话的 id/turns', () => {
    expect(agentHistoryProblem(history())).toBeNull()
    expect(agentHistoryProblem({ version: 2, conversations: [] })).toBe('version 必须是 1')
    expect(agentHistoryProblem({ version: 1 })).toBe('conversations 必须是数组')
    expect(agentHistoryProblem([])).toBe('顶层必须是对象')
  })
})

describe('GET/PUT /agent/history', () => {
  let app
  let baseUrl

  async function start(withStore = true) {
    app = createHostServer({
      opencliEntry: 'C:\\fixture\\dist\\src\\main.js',
      policy: { opencliVersion: '1.8.6', description: 'test policy', decisionByKey: new Map() },
      allowedOrigins: [origin],
      ...(withStore ? { agentHistoryStore: createAgentHistoryStore({ dir: join(dir, 'agent') }) } : {}),
    })
    baseUrl = `http://127.0.0.1:${(await app.listen({ port: 0 })).port}`
  }
  const put = (body, headers = {}, path = '/agent/history') => fetch(`${baseUrl}${path}`, {
    method: 'PUT',
    headers: { Origin: origin, 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
  const get = (headers = { Origin: origin }, path = '/agent/history') => fetch(`${baseUrl}${path}`, { headers })

  afterEach(async () => { await app?.close(); app = undefined })

  it('PUT 写入后 GET 读回,文件落在 <dir>/history.json', async () => {
    await start()
    expect(await (await get()).json()).toEqual({ exists: false, history: null, savedAt: null })
    const response = await put(history())
    expect(response.status).toBe(200)
    expect(await (await get()).json()).toMatchObject({ exists: true, history: history() })
    expect(JSON.parse(readFileSync(join(dir, 'agent', 'history.json'), 'utf8'))).toEqual(history())
  })

  it('结构校验失败返回 400,文件损坏时 GET 返回 500', async () => {
    await start()
    const invalid = await put({ version: 1, conversations: 'x' })
    expect(invalid.status).toBe(400)
    expect(await invalid.json()).toMatchObject({ reasonCode: 'agent-history-invalid' })

    mkdirSync(join(dir, 'agent'), { recursive: true })
    writeFileSync(join(dir, 'agent', 'history.json'), 'garbage')
    const corrupt = await get()
    expect(corrupt.status).toBe(500)
    expect(await corrupt.json()).toMatchObject({ reasonCode: 'agent-history-corrupt' })
  })

  it('Origin 不在白名单时 403;没有接入存储时 503', async () => {
    await start()
    expect((await get({ Origin: 'http://evil.example' })).status).toBe(403)
    expect((await put(history(), { Origin: 'http://evil.example' })).status).toBe(403)
    await app.close()
    await start(false)
    expect((await get()).status).toBe(503)
  })

  it('旧的 /dot/history 不再开放', async () => {
    await start()
    expect((await get({ Origin: origin }, '/dot/history')).status).toBe(404)
    expect((await put(history(), {}, '/dot/history')).status).toBe(404)
  })
})
