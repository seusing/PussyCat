// 「登录信息」里显示的小红书账号在哪个地区(大陆版 xiaohongshu / 国际版 rednote)。
// 每次身份检查(xiaohongshu/whoami)或切换账号成功后记下;之后宿主起的每条命令都经环境变量拿到它,
// 两个地区都登录着时,命令和点点都用「登录信息」里那个账号(opencli-overrides/xiaohongshu/region.js)。
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export const XHS_REGION_ENV = 'PUSSYCAT_XHS_REGION'
const REGIONS = ['xiaohongshu', 'rednote']
const SOURCES = new Set(['xiaohongshu/whoami', 'xiaohongshu/switch-account'])

function readRegion(file) {
  if (!file) return null
  try {
    const region = JSON.parse(readFileSync(file, 'utf8'))?.region
    return REGIONS.includes(region) ? region : null
  } catch {
    return null
  }
}

/** @param {{ file?: string }} options file:记在哪(装机版在数据目录的 node-state 下);不给就只记在内存里 */
export function createXhsAccountMemory({ file } = {}) {
  let region = readRegion(file)
  const persist = () => {
    if (!file) return
    try {
      mkdirSync(dirname(file), { recursive: true })
      const temp = `${file}.tmp`
      writeFileSync(temp, `${JSON.stringify({ region, recordedAt: new Date().toISOString() })}\n`)
      renameSync(temp, file)
    } catch (error) {
      // 写不下只影响下次启动:这次运行里内存中的记录照样生效
      console.warn(`[opencli-host] 记不下小红书账号所在地区: ${error instanceof Error ? error.message : error}`)
    }
  }
  return {
    region: () => region,
    /** 起子进程时并进环境变量 */
    env: () => (region ? { [XHS_REGION_ENV]: region } : {}),
    /** 每条运行结束时调用:身份检查、切换账号成功了就记下账号所在地区 */
    observe(request, event) {
      if (!SOURCES.has(request?.commandKey) || event?.outcome !== 'success') return
      const next = Array.isArray(event.result) ? event.result[0]?.region : undefined
      if (!REGIONS.includes(next) || next === region) return
      region = next
      persist()
    },
  }
}
