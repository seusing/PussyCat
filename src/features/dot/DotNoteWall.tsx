import { useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, Clapperboard, ExternalLink, Heart, Play, X } from 'lucide-react'
import { useAppStore } from '../../store/appStore'
import { DotAvatar } from './DotAvatar'
import { noteImageUrl, useXhsImage } from './dotImages'
import { cardHeight, coverRatio, masonry, wallColumns } from './dotMasonry'
import { DOT_CHAT_COMMAND, type DotNoteImage, type DotReference } from './dotProtocol'

// 引用的笔记:瀑布流卡片(封面、标题、作者、赞数),点开是笔记详情(全部配图、全文、打开原文、送去视频解析)。

function useWidth(ref: RefObject<HTMLElement>): number {
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const node = ref.current
    if (!node || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? 0))
    observer.observe(node)
    return () => observer.disconnect()
  }, [ref])
  return width
}

/** 作者头像:有头像图就用(经宿主取回),没有或还没取到就是昵称首字。 */
function NoteAvatar({ name, avatar, baseUrl, size }: { name: string; avatar?: string; baseUrl?: string; size: number }) {
  const src = useXhsImage(baseUrl, avatar ?? '')
  return src
    ? <img className="dot-avatar dot-avatar-image" src={src} alt="" aria-hidden="true" style={{ width: size, height: size }} />
    : <DotAvatar name={name} size={size} />
}

const titleOf = (item: DotReference) => item.title || '无标题笔记'
const excerptOf = (item: DotReference) => (item.content || item.quote).replace(/\s+/g, ' ').trim()

function NoteCard({ item, baseUrl, load, onOpen }: {
  item: DotReference
  baseUrl?: string
  /** 卡片展开过才去取封面和头像 */
  load: boolean
  onOpen: (opener: HTMLElement) => void
}) {
  const cover = item.images?.[0]
  const src = useXhsImage(load ? baseUrl : undefined, cover ? noteImageUrl(cover.fileId, 'thumb') : '')
  const title = titleOf(item)
  return (
    <button
      type="button"
      className="dot-note-card"
      data-testid={`dot-ref-${item.noteId}`}
      aria-haspopup="dialog"
      onClick={(event) => onOpen(event.currentTarget)}
    >
      {cover
        ? (
          <span className="dot-note-cover" style={{ aspectRatio: `1 / ${coverRatio(cover)}` }}>
            {src && <img src={src} alt="" />}
            {item.noteType === 'video' && <span className="dot-note-badge" aria-label="视频"><Play size={11} fill="currentColor" aria-hidden="true" /></span>}
          </span>
        )
        : <span className="dot-note-excerpt">{excerptOf(item) || title}</span>}
      <span className="dot-note-title">{title}</span>
      <span className="dot-note-meta">
        <NoteAvatar name={item.author || title} avatar={load ? item.avatar : undefined} baseUrl={baseUrl} size={16} />
        <span className="dot-note-author">{item.author}</span>
        {item.likes && <span className="dot-note-likes"><Heart size={11} aria-hidden="true" />{item.likes}</span>}
      </span>
    </button>
  )
}

// 正文里的 #话题 标出来
function withTopics(text: string): ReactNode[] {
  return text.split(/(#[^\s#]+)/g).map((part, index) => (
    part.length > 1 && part.startsWith('#') ? <span key={index} className="dot-note-topic">{part}</span> : part
  ))
}

function NoteGallery({ images, baseUrl, video, url }: { images: DotNoteImage[]; baseUrl?: string; video: boolean; url: string }) {
  const [index, setIndex] = useState(0)
  const image = images[Math.min(index, images.length - 1)]
  // 大图没到之前先用卡片已经取回的小图顶着
  const thumb = useXhsImage(baseUrl, noteImageUrl(image.fileId, 'thumb'))
  const large = useXhsImage(baseUrl, noteImageUrl(image.fileId, 'large'))
  const count = images.length
  useEffect(() => {
    if (count < 2) return undefined
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft') setIndex((current) => (current - 1 + count) % count)
      else if (event.key === 'ArrowRight') setIndex((current) => (current + 1) % count)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [count])
  return (
    <div className="dot-note-gallery" data-testid="dot-note-gallery">
      {(large || thumb) && <img key={image.fileId} src={large || thumb} alt="" />}
      {video && (
        <a className="dot-note-watch" href={url} target="_blank" rel="noopener noreferrer" aria-label="在小红书里看视频" title="在小红书里看视频">
          <Play size={22} fill="currentColor" aria-hidden="true" />
        </a>
      )}
      {count > 1 && (
        <>
          <button type="button" className="dot-note-nav is-prev" aria-label="上一张" onClick={() => setIndex((index - 1 + count) % count)}>
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <button type="button" className="dot-note-nav is-next" aria-label="下一张" onClick={() => setIndex((index + 1) % count)}>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
          <span className="dot-note-count">{index + 1}/{count}</span>
        </>
      )}
    </div>
  )
}

/** 笔记详情:盖在整个窗口上;Esc、点外面、右上角都能关,关了焦点回到那张卡片。 */
function NoteDetail({ item, baseUrl, onClose }: { item: DotReference; baseUrl?: string; onClose: () => void }) {
  const titleId = useId()
  const closeRef = useRef<HTMLButtonElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const setVkHandoff = useAppStore((state) => state.setVkHandoff)
  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true })
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onCloseRef.current()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [])
  const images = item.images ?? []
  const text = item.content || item.quote
  const facts = [item.time, item.likes && `${item.likes} 赞`].filter(Boolean)
  return createPortal(
    <div className="dot-note-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`dot-note-detail${images.length ? '' : ' is-text'}`}
        data-testid="dot-note-detail"
      >
        {images.length > 0 && <NoteGallery images={images} baseUrl={baseUrl} video={item.noteType === 'video'} url={item.url} />}
        <div className="dot-note-body">
          <header>
            <NoteAvatar name={item.author || titleOf(item)} avatar={item.avatar} baseUrl={baseUrl} size={28} />
            <span className="dot-note-author">{item.author}</span>
            <button ref={closeRef} type="button" className="dot-note-close" aria-label="关闭" onClick={onClose}>
              <X size={16} aria-hidden="true" />
            </button>
          </header>
          <div className="dot-note-scroll">
            <h3 id={titleId}>{titleOf(item)}</h3>
            {text && <p className="dot-note-content">{withTopics(text)}</p>}
            {facts.length > 0 && <p className="dot-note-facts">{facts.join(' · ')}</p>}
          </div>
          <footer className="dot-ref-actions">
            <a href={item.url} target="_blank" rel="noopener noreferrer">
              <ExternalLink size={13} aria-hidden="true" />打开原文
            </a>
            {item.noteType === 'video' && (
              <button
                type="button"
                data-testid={`dot-ref-send-${item.noteId}`}
                onClick={() => {
                  onClose()
                  setVkHandoff({ url: item.url, commandKey: DOT_CHAT_COMMAND, collectedAt: Date.now() })
                }}
              >
                <Clapperboard size={13} aria-hidden="true" />送去视频解析
              </button>
            )}
          </footer>
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** 引用笔记的瀑布流。active:这一处展开着(第一次展开时才去取图片)。 */
export function DotNoteWall({ references, baseUrl, active }: { references: DotReference[]; baseUrl?: string; active: boolean }) {
  const wallRef = useRef<HTMLDivElement>(null)
  const width = useWidth(wallRef)
  const columns = wallColumns(width)
  const layout = useMemo(() => masonry(references, columns, (item) => cardHeight(item.images?.[0])), [references, columns])
  const [load, setLoad] = useState(active)
  const [opened, setOpened] = useState<number | null>(null)
  const openerRef = useRef<HTMLElement | null>(null)
  useEffect(() => { if (active) setLoad(true) }, [active])
  const close = () => {
    setOpened(null)
    openerRef.current?.focus({ preventScroll: true })
  }
  return (
    <div ref={wallRef} className="dot-note-wall" data-testid="dot-note-wall" role="list" aria-label="引用的笔记">
      {layout.map((column, columnIndex) => (
        <div key={columnIndex} className="dot-note-column">
          {column.map(({ item, index }) => (
            <div key={item.noteId} role="listitem" className="dot-note-item" style={{ animationDelay: `${index * 40}ms` }}>
              <NoteCard
                item={item}
                baseUrl={baseUrl}
                load={load}
                onOpen={(opener) => {
                  openerRef.current = opener
                  setOpened(index)
                }}
              />
            </div>
          ))}
        </div>
      ))}
      {opened !== null && references[opened] && <NoteDetail item={references[opened]} baseUrl={baseUrl} onClose={close} />}
    </div>
  )
}
