import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { XHS_REGION_ENV, createXhsAccountMemory } from './xhs-account.mjs'

const dirs = []
const tempFile = () => {
  const dir = mkdtempSync(join(tmpdir(), 'xhs-account-'))
  dirs.push(dir)
  return join(dir, 'node-state', 'xhs-account.json')
}
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

const whoami = { runId: 'r1', commandKey: 'xiaohongshu/whoami', argv: [] }
const done = (region, outcome = 'success') => ({ runId: 'r1', at: 0, outcome, result: [{ username: 'Sing.', followers: 27, region }] })

describe('createXhsAccountMemory', () => {
  it('身份检查、切换账号成功了才记;别的命令、失败的、认不出的地区都不算', () => {
    const memory = createXhsAccountMemory()
    expect(memory.env()).toEqual({})
    memory.observe({ ...whoami, commandKey: 'xiaohongshu/liked' }, done('rednote'))
    memory.observe(whoami, done('rednote', 'error'))
    memory.observe(whoami, done('mars'))
    expect(memory.region()).toBeNull()

    memory.observe(whoami, done('rednote'))
    expect(memory.env()).toEqual({ [XHS_REGION_ENV]: 'rednote' })
    memory.observe({ ...whoami, commandKey: 'xiaohongshu/switch-account' }, done('xiaohongshu'))
    expect(memory.region()).toBe('xiaohongshu')
  })

  it('记到文件里,重启后接着用;文件坏了当没记过', () => {
    const file = tempFile()
    createXhsAccountMemory({ file }).observe(whoami, done('rednote'))
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ region: 'rednote' })
    expect(createXhsAccountMemory({ file }).region()).toBe('rednote')

    writeFileSync(file, 'not json')
    expect(createXhsAccountMemory({ file }).region()).toBeNull()
  })
})
