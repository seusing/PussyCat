/**
 * 把 Windows 系统代理交给 OpenCLI 子进程。
 *
 * 浏览器走系统代理,所以页面里能打开 X、YouTube;但 OpenCLI 有一部分请求在 Node 里自己发
 * (X 的图片和直链视频下载、quote/reply 的 --image-url),它只认 HTTPS_PROXY 这类环境变量
 * (dist/src/node-network.js),而装机版从开始菜单启动时没有这些变量,于是在需要代理的网络里连不上。
 * 这里读系统代理设置(就是 Chrome 用的那份),换成环境变量;yt-dlp 也认这些变量。
 *
 * 用户自己设了代理环境变量就不动它。只认「手动设置代理」里的地址,不认 PAC 脚本。
 */

import { execFileSync } from 'node:child_process'

const PROXY_ENV_NAMES = ['HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY']
const INTERNET_SETTINGS_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'
const LOOPBACK = ['localhost', '127.0.0.1', '::1']

/** `reg query` 的输出 → { ProxyEnable, ProxyServer, ProxyOverride } 中出现的值 */
export function parseRegQuery(output) {
  const values = {}
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s+(\S+)\s+REG_\w+\s+(.*?)\s*$/.exec(line)
    if (match) values[match[1]] = match[2]
  }
  return values
}

function withScheme(address) {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(address) ? address : `http://${address}`
}

/**
 * ProxyServer 有两种写法:「127.0.0.1:7890」(所有协议共用),或「http=…;https=…;socks=…」(按协议分)。
 * 只有 socks 的情况 Node 这边用不了,当作没有代理。
 * ProxyOverride 里开头的 * 去掉(「*.local」→「.local」,「*zhihu.com」→「zhihu.com」);
 * 「<local>」和 IP 通配(192.168.*)没法写进 NO_PROXY,丢掉。
 */
export function proxyEnvFromSettings({ ProxyEnable, ProxyServer, ProxyOverride } = {}) {
  if (Number(ProxyEnable) !== 1 || !ProxyServer?.trim()) return {}
  let http
  let https
  if (ProxyServer.includes('=')) {
    const byProtocol = Object.fromEntries(ProxyServer.split(';')
      .map((part) => part.split('=').map((piece) => piece.trim()))
      .filter(([protocol, address]) => protocol && address)
      .map(([protocol, address]) => [protocol.toLowerCase(), address]))
    http = byProtocol.http
    https = byProtocol.https ?? byProtocol.http
  } else {
    http = https = ProxyServer.trim()
  }
  if (!http && !https) return {}

  const bypass = (ProxyOverride ?? '').split(';')
    .map((entry) => entry.trim())
    .filter((entry) => entry && entry !== '<local>')
    .map((entry) => (entry.startsWith('*') ? entry.slice(1) : entry))
    .filter((entry) => !entry.includes('*'))
  return {
    ...(https ? { HTTPS_PROXY: withScheme(https) } : {}),
    ...(http ? { HTTP_PROXY: withScheme(http) } : {}),
    NO_PROXY: [...new Set([...LOOPBACK, ...bypass])].join(','),
  }
}

function readInternetSettings() {
  return parseRegQuery(execFileSync('reg', ['query', INTERNET_SETTINGS_KEY], {
    encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
  }))
}

/**
 * 每次起子进程时现读:代理软件随时会开关系统代理,读一次注册表只要几十毫秒。
 * 读不到(非 Windows、注册表出错)就返回空对象,子进程照旧直连。
 */
export function systemProxyEnv({ env = process.env, platform = process.platform, readSettings = readInternetSettings } = {}) {
  if (platform !== 'win32') return {}
  if (PROXY_ENV_NAMES.some((name) => env[name] || env[name.toLowerCase()])) return {}
  try {
    return proxyEnvFromSettings(readSettings())
  } catch {
    return {}
  }
}
