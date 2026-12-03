// 视频解析链接框的输入整理:把任意粘贴/输入的文本规整成「一条一个来源」。
//
// 来源只有三类:http(s) 链接、本地绝对路径、`upload:` 引用。聊天软件多选复制会带上
// 发送人和时间,分享文案会带上标题和说明,这些都不是来源。

const VERBATIM_LINE = /^(?:upload:|[A-Za-z]:[\\/]|\\\\|\/)/
// 链接到空白或中日文标点/引号为止:这些字符不会以未转义形式出现在 URL 里。
export const LINK_PATTERN = /https?:\/\/[^\s‘-”…　-〿＀-￯]+/gi
const TRAILING_PUNCTUATION = /[.,;:!?)\]}>'"]+$/

// 小红书作者主页:/user/profile/<作者ID>,后面再跟一段笔记 ID 的才是笔记。
const XHS_PROFILE_PATH = /^\/user\/profile\/[^/]+\/?$/i

function isXhsAuthorProfile(link: string): boolean {
  try {
    const { hostname, pathname } = new URL(link)
    return (hostname === 'xiaohongshu.com' || hostname.endsWith('.xiaohongshu.com')) && XHS_PROFILE_PATH.test(pathname)
  } catch {
    return false
  }
}

// 国际版(rednote)网页上的笔记链接换成大陆站的同一条笔记:路径和参数(含 xsec_token)两边通用,
// 往后的识别、点点、解析就都只认 xiaohongshu.com,用户不用管自己的账号在哪边。
function toXiaohongshuHost(link: string): string {
  try {
    const url = new URL(link)
    if (url.hostname !== 'rednote.com' && url.hostname !== 'www.rednote.com') return link
    url.hostname = 'www.xiaohongshu.com'
    return url.toString()
  } catch {
    return link
  }
}

export function extractSources(text: string): { sources: string[]; dropped: number } {
  const sources = new Set<string>()
  let dropped = 0
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    if (VERBATIM_LINE.test(line)) {
      sources.add(line)
      continue
    }
    const links = line.match(LINK_PATTERN)
    if (!links) {
      dropped += 1
      continue
    }
    for (const link of links) sources.add(toXiaohongshuHost(link.replace(TRAILING_PUNCTUATION, '')))
  }
  return { sources: [...sources], dropped }
}

/**
 * 粘贴文本里除了来源还有别的内容时,返回清理后的结果;没有可用来源,或文本本来就干净,返回 null。
 * 小红书搜索结果会在每条笔记链接旁带一条作者主页链接,那不是笔记,粘贴时去掉并计入 profiles;
 * 提交时的 extractSources 不做这个判断,手动输入的主页链接照旧提交,由引擎给出明确的错误。
 */
export function cleanPastedSources(text: string): { sources: string[]; dropped: number; profiles: number } | null {
  const extracted = extractSources(text)
  const sources = extracted.sources.filter((source) => !isXhsAuthorProfile(source))
  if (sources.length === 0) return null
  const profiles = extracted.sources.length - sources.length
  const kept = new Set(extracted.sources)
  const alreadyClean = extracted.dropped === 0 && profiles === 0
    && text.split(/\r?\n/).every((line) => !line.trim() || kept.has(line.trim()))
  return alreadyClean ? null : { sources, dropped: extracted.dropped, profiles }
}
