import { describe, expect, it } from 'vitest'
import { dotChatRunId, dotStopRunId, isDotRunId, isDotStopRunId, parseDotLine, parseDotReference } from './dotProtocol'

const line = (event: Record<string, unknown>) => `@@zz-dot ${JSON.stringify(event)}`

describe('parseDotLine', () => {
  it('解析各类事件', () => {
    expect(parseDotLine(line({ type: 'start', conversationId: 'c1', messageId: 'm1', region: 'rednote' })))
      .toEqual({ type: 'start', conversationId: 'c1', messageId: 'm1' })
    expect(parseDotLine(line({ type: 'status', text: '正在搜索相关笔记' }))).toEqual({ type: 'status', text: '正在搜索相关笔记' })
    expect(parseDotLine(line({ type: 'delta', text: '你好' }))).toEqual({ type: 'delta', text: '你好' })
    expect(parseDotLine(line({ type: 'replace', text: '' }))).toEqual({ type: 'replace', text: '' })
    expect(parseDotLine(line({ type: 'done', sourceTotal: 'ai为你回答', interrupted: false })))
      .toEqual({ type: 'done', sourceTotal: 'ai为你回答', interrupted: false, followUps: [] })
    expect(parseDotLine(line({ type: 'done', sourceTotal: '', interrupted: false, followUps: [' 肇庆怎么玩 ', '', 3, '肇庆怎么玩', '清远', '惠州', '珠海', '顺德'] })))
      .toMatchObject({ followUps: ['肇庆怎么玩', '清远', '惠州', '珠海'] })
    expect(parseDotLine(line({ type: 'error', message: '' }))).toEqual({ type: 'error', message: '点点这次没有答出来' })
  })

  it('opencli 自己的警告、坏 JSON、未知类型一律忽略', () => {
    expect(parseDotLine('  Extension update available: v1.0.26 → v1.0.27')).toBeNull()
    expect(parseDotLine('@@zz-dot {not json')).toBeNull()
    expect(parseDotLine(line({ type: 'mystery' }))).toBeNull()
    expect(parseDotLine(line({ type: 'delta', text: '' }))).toBeNull()
    expect(parseDotLine('@@zz-dot [1,2]')).toBeNull()
  })

  it('行尾的 \\r 不影响解析', () => {
    expect(parseDotLine(`${line({ type: 'delta', text: 'a' })}\r`)).toEqual({ type: 'delta', text: 'a' })
  })

  it('引用只收带笔记 id 和 https 链接的条目', () => {
    const good = { noteId: '69bbe9d8000000001a02e786', title: '黄金', author: '某人', noteType: 'video', url: 'https://www.xiaohongshu.com/explore/69bbe9d8000000001a02e786', quote: '摘录' }
    const parsed = parseDotLine(line({
      type: 'references',
      items: [good, { ...good, noteId: 'bad' }, { ...good, url: 'javascript:alert(1)' }, null, { ...good, noteType: 'weird' }],
    }))
    expect(parsed).toEqual({ type: 'references', items: [good, { ...good, noteType: '' }] })
  })
})

describe('parseDotReference', () => {
  const base = { noteId: '69bbe9d8000000001a02e786', title: 't', author: 'a', noteType: 'video', url: 'https://www.xiaohongshu.com/explore/69bbe9d8000000001a02e786', quote: 'q' }

  it('全文、配图、头像、赞数、时间有就留下;配图只收图床 id 合规、宽高为正的', () => {
    expect(parseDotReference({
      ...base,
      content: '正文',
      images: [
        { fileId: '1040g2sg31sd47j98lke05n9dg6qlmt5sus1h7s0', width: 1080, height: 1440 },
        { fileId: '../etc/passwd', width: 1, height: 1 },
        { fileId: '1040g2sg31sd47j98lke05n9dg6qlmt5sus1h7s1', width: 0, height: 10 },
      ],
      avatar: 'https://sns-avatar-qc.xhscdn.com/avatar/x',
      likes: '102',
      time: '3天前',
    })).toEqual({
      ...base,
      content: '正文',
      images: [{ fileId: '1040g2sg31sd47j98lke05n9dg6qlmt5sus1h7s0', width: 1080, height: 1440 }],
      avatar: 'https://sns-avatar-qc.xhscdn.com/avatar/x',
      likes: '102',
      time: '3天前',
    })
  })

  it('旧记录没有这些字段照样读;不是 https 的头像不要', () => {
    expect(parseDotReference(base)).toEqual(base)
    expect(parseDotReference({ ...base, avatar: 'http://sns-avatar-qc.xhscdn.com/avatar/x', images: 'x' })).toEqual(base)
  })
})

describe('运行 id', () => {
  it('提问和停止都归点点通道,停止可单独认出', () => {
    expect(isDotRunId(dotChatRunId('a'))).toBe(true)
    expect(isDotRunId(dotStopRunId('a'))).toBe(true)
    expect(isDotStopRunId(dotStopRunId('a'))).toBe(true)
    expect(isDotStopRunId(dotChatRunId('a'))).toBe(false)
    expect(isDotRunId('login-check:xiaohongshu:1')).toBe(false)
  })
})
