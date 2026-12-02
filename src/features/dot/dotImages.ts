import { useEffect, useState } from 'react'

// 小红书的图片:应用 CSP 只放行 'self'、data:、blob:,图片经宿主的 /xhs-image 取回(宿主只放行小红书图床),
// 转成 blob: 地址交给 <img>。配图用公开图床地址 ci.xiaohongshu.com/<图床 id>,按要的宽度现拼。
// 同一张图这次运行里只取一次:卡片和详情反复打开都不再请求。

const IMAGE_ORIGIN = 'https://ci.xiaohongshu.com'
const WIDTH = { thumb: 480, large: 1440 } as const
export type NoteImageSize = keyof typeof WIDTH

export const noteImageUrl = (fileId: string, size: NoteImageSize) => `${IMAGE_ORIGIN}/${fileId}?imageView2/2/w/${WIDTH[size]}/format/webp`

export const xhsImageProxyUrl = (baseUrl: string, remote: string) =>
  `${baseUrl.replace(/\/$/, '')}/xhs-image?url=${encodeURIComponent(remote)}`

// 最多留这么多张;再多就丢最早的(那时它基本早已不在屏幕上)
const MAX_CACHED = 300
const pending = new Map<string, Promise<string>>()
const loaded = new Map<string, string>()

export function loadXhsImage(baseUrl: string, remote: string): Promise<string> {
  const key = `${baseUrl}|${remote}`
  const cached = pending.get(key)
  if (cached) return cached
  const request = fetch(xhsImageProxyUrl(baseUrl, remote))
    .then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.blob()
    })
    .then((blob) => {
      const url = URL.createObjectURL(blob)
      loaded.set(key, url)
      return url
    })
  // 失败的不留,下次打开再取
  request.catch(() => pending.delete(key))
  pending.set(key, request)
  if (pending.size > MAX_CACHED) {
    const [oldest] = pending.keys()
    pending.delete(oldest)
    const url = loaded.get(oldest)
    loaded.delete(oldest)
    if (url) URL.revokeObjectURL(url)
  }
  return request
}

/** 小红书图片的 blob: 地址;没有宿主(演示模式)、还没取到或取失败时是空串。 */
export function useXhsImage(baseUrl: string | undefined, remote: string): string {
  const key = baseUrl && remote ? `${baseUrl}|${remote}` : ''
  const [src, setSrc] = useState(() => (key ? loaded.get(key) ?? '' : ''))
  useEffect(() => {
    if (!baseUrl || !remote) {
      setSrc('')
      return undefined
    }
    const ready = loaded.get(`${baseUrl}|${remote}`)
    if (ready) {
      setSrc(ready)
      return undefined
    }
    setSrc('')
    let alive = true
    loadXhsImage(baseUrl, remote).then((url) => { if (alive) setSrc(url) }, () => {})
    return () => { alive = false }
  }, [baseUrl, remote])
  return src
}
