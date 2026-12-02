import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadXhsImage, noteImageUrl, xhsImageProxyUrl } from './dotImages'

afterEach(() => vi.unstubAllGlobals())

describe('小红书图片', () => {
  it('配图按要的宽度拼公开图床地址,经本地服务取', () => {
    expect(noteImageUrl('1040g2sg31sd47j98lke05n9dg6qlmt5sus1h7s0', 'thumb'))
      .toBe('https://ci.xiaohongshu.com/1040g2sg31sd47j98lke05n9dg6qlmt5sus1h7s0?imageView2/2/w/480/format/webp')
    expect(xhsImageProxyUrl('http://127.0.0.1:43117/', 'https://ci.xiaohongshu.com/a?x=1'))
      .toBe('http://127.0.0.1:43117/xhs-image?url=https%3A%2F%2Fci.xiaohongshu.com%2Fa%3Fx%3D1')
  })

  it('同一张图只取一次;取失败的不留,下次再取', async () => {
    const fetchMock = vi.fn(async () => new Response(new Blob(['img']), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:one') }))
    await expect(loadXhsImage('http://host', 'https://ci.xiaohongshu.com/once')).resolves.toBe('blob:one')
    await expect(loadXhsImage('http://host', 'https://ci.xiaohongshu.com/once')).resolves.toBe('blob:one')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    fetchMock.mockResolvedValueOnce(new Response('no', { status: 403 }))
    await expect(loadXhsImage('http://host', 'https://ci.xiaohongshu.com/fails')).rejects.toThrow('HTTP 403')
    await Promise.resolve()
    await expect(loadXhsImage('http://host', 'https://ci.xiaohongshu.com/fails')).resolves.toBe('blob:one')
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })
})
