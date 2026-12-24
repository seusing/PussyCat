// 宿主向外取东西(公众号文章、小红书图片、Google 趋势榜单)用的 fetch:设了 HTTPS_PROXY / HTTP_PROXY
// 或调用方给了 proxy 就走代理,代理连不上时丢掉旧连接,下次重建。
import { fetch as undiciFetch, ProxyAgent } from 'undici'

let proxyAgent
let proxyUrl

function resetProxyAgent() {
  const agent = proxyAgent
  proxyAgent = undefined
  proxyUrl = undefined
  try {
    agent?.destroy?.()?.catch?.(() => {})
  } catch {
    // 清理失败不能连累下一次请求。
  }
}

const envProxy = () => process.env.HTTPS_PROXY || process.env.https_proxy
  || process.env.HTTP_PROXY || process.env.http_proxy

export function proxyFetch(url, init = {}, proxy = envProxy()) {
  if (!proxy) return undiciFetch(url, init)
  if (!proxyAgent || proxyUrl !== proxy) {
    resetProxyAgent()
    proxyAgent = new ProxyAgent(proxy)
    proxyUrl = proxy
  }
  const dispatcher = proxyAgent
  return undiciFetch(url, { ...init, dispatcher }).catch((error) => {
    if (proxyAgent === dispatcher) resetProxyAgent()
    throw error
  })
}
