// 作者头像的占位:取昵称第一个字,底色按昵称固定挑一个。真头像取回来之前、或者笔记没给头像时用它。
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
