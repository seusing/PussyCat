// 小红书笔记图片和头像:渲染进程的 CSP 只放行 'self'、data:、blob:,图片经宿主取回再交给前端。
// 只放行小红书自己的图床(ci.xiaohongshu.com 与 *.xhscdn.com),否则这个端点就成了任意地址的代理。
import { proxyFetch } from './proxy-fetch.mjs'

export class XhsImageError extends Error {
  constructor(statusCode, reasonCode, message) {
    super(message)
    this.name = 'XhsImageError'
    this.statusCode = statusCode
    this.reasonCode = reasonCode
  }
}

export const isXhsImageHost = (hostname) => hostname === 'ci.xiaohongshu.com' || hostname.endsWith('.xhscdn.com')

export async function requestXhsImage(value, { fetchImpl = proxyFetch } = {}) {
  let remote
  try { remote = new URL(value) } catch { throw new XhsImageError(400, 'xhs-image-url-invalid', '小红书图片地址无效') }
  if (remote.protocol !== 'https:' || remote.port || remote.username || remote.password || !isXhsImageHost(remote.hostname)) {
    throw new XhsImageError(400, 'xhs-image-url-invalid', '小红书图片地址无效')
  }
  return fetchImpl(remote.href, { redirect: 'manual' })
}
