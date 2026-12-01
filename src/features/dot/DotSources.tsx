import { Clapperboard, ExternalLink } from 'lucide-react'
import { useAppStore } from '../../store/appStore'
import { DotCarousel } from './DotCarousel'
import { DOT_CHAT_COMMAND, type DotReference } from './dotProtocol'

// 作者头像:取昵称第一个字,底色按昵称固定挑一个(笔记封面图被应用的 CSP 挡着,不远程加载)
const AVATAR_COLORS = ['#3fb950', '#4f8cff', '#d29922', '#db61a2', '#39c5cf', '#a371f7', '#f0883e']

function avatarColor(name: string): string {
  let hash = 0
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)!) >>> 0
  return AVATAR_COLORS[hash % AVATAR_COLORS.length]
}

export function DotAvatar({ name, size = 16 }: { name: string; size?: number }) {
  const label = name.trim() || '?'
  return (
    <span
      className="dot-avatar"
      aria-hidden="true"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.6), background: avatarColor(label) }}
    >
      {Array.from(label)[0]}
    </span>
  )
}

/** 引用的一篇笔记:作者、类型、标题、引用的原文和操作。 */
function DotReferenceCard({ item }: { item: DotReference }) {
  const setVkHandoff = useAppStore((state) => state.setVkHandoff)
  return (
    <article className="dot-insight-card dot-ref-card" data-testid={`dot-ref-${item.noteId}`}>
      <div className="dot-insight-card-head">
        <span className="dot-ref-byline">
          <DotAvatar name={item.author || item.title} />
          {item.author && <span className="dot-ref-author">{item.author}</span>}
        </span>
        {item.noteType && <span className="dot-ref-type">{item.noteType === 'video' ? '视频' : '图文'}</span>}
      </div>
      <h4 className="dot-ref-title">{item.title || '无标题笔记'}</h4>
      {item.quote && <p className="dot-ref-quote">{item.quote}</p>}
      <div className="dot-ref-actions">
        <a href={item.url} target="_blank" rel="noopener noreferrer">
          <ExternalLink size={13} aria-hidden="true" />打开原文
        </a>
        {item.noteType === 'video' && (
          <button
            type="button"
            data-testid={`dot-ref-send-${item.noteId}`}
            onClick={() => setVkHandoff({ url: item.url, commandKey: DOT_CHAT_COMMAND, collectedAt: Date.now() })}
          >
            <Clapperboard size={13} aria-hidden="true" />送去视频解析
          </button>
        )}
      </div>
    </article>
  )
}

/** 动作行里的出处按钮:几个作者头像叠在一起 +「N 篇笔记」。 */
export function DotSourcesToggle({ references, open, onToggle }: { references: DotReference[]; open: boolean; onToggle: () => void }) {
  const authors = [...new Set(references.map((item) => item.author || item.title))].slice(0, 4)
  return (
    <button type="button" className="dot-sources-toggle" data-testid="dot-sources-toggle" aria-expanded={open} onClick={onToggle}>
      <span className="dot-avatar-stack">
        {authors.map((name) => <DotAvatar key={name} name={name} size={15} />)}
      </span>
      <span>引用 {references.length} 篇笔记</span>
    </button>
  )
}

export function DotSourceCards({ references, open }: { references: DotReference[]; open: boolean }) {
  return (
    // 收起时用 visibility 藏住(CSS 里等收起动画放完再藏),里面的按钮不会被 Tab 到
    <div className="dot-sources" data-open={open} aria-hidden={!open}>
      <div className="dot-sources-inner">
        <DotCarousel
          label="引用的笔记"
          testId="dot-sources-cards"
          count={references.length}
          renderPage={(index) => <DotReferenceCard item={references[index]} />}
        />
      </div>
    </div>
  )
}
