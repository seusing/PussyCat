import { DotAvatar } from './DotAvatar'
import { DotNoteWall } from './DotNoteWall'
import type { DotReference } from './dotProtocol'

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

export function DotSourceCards({ references, open, baseUrl }: { references: DotReference[]; open: boolean; baseUrl?: string }) {
  return (
    // 收起时用 visibility 藏住(CSS 里等收起动画放完再藏),里面的按钮不会被 Tab 到
    <div className="dot-sources" data-open={open} aria-hidden={!open}>
      <div className="dot-sources-inner">
        <DotNoteWall references={references} baseUrl={baseUrl} active={open} />
      </div>
    </div>
  )
}
