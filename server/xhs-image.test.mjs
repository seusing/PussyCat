import { describe, expect, it, vi } from 'vitest'
import { XhsImageError, requestXhsImage } from './xhs-image.mjs'

describe('requestXhsImage', () => {
  it.each([
    'https://ci.xiaohongshu.com/1040g2sg31sd47j98lke05n9dg6qlmt5sus1h7s0?imageView2/2/w/400/format/webp',
    'https://sns-avatar-qc.xhscdn.com/avatar/1040g2jo31jcor16s32005p8cdv84gs75j2do9o8?imageView2/2/w/80/format/jpg',
  ])('只从小红书图床取:%s', async (url) => {
    const fetchImpl = vi.fn(async () => new Response('img', { status: 200 }))
    await requestXhsImage(url, { fetchImpl })
    expect(fetchImpl).toHaveBeenCalledWith(url, { redirect: 'manual' })
  })

  it.each([
    'http://ci.xiaohongshu.com/a.jpg',
    'https://xhscdn.com.evil.example/a.jpg',
    'https://www.xiaohongshu.com/explore/1',
    'https://ci.xiaohongshu.com:8443/a.jpg',
    'not a url',
  ])('别的地址一律拒绝:%s', async (url) => {
    const fetchImpl = vi.fn()
    await expect(requestXhsImage(url, { fetchImpl })).rejects.toMatchObject({ statusCode: 400, reasonCode: 'xhs-image-url-invalid' })
    await expect(requestXhsImage(url, { fetchImpl })).rejects.toBeInstanceOf(XhsImageError)
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
