import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type ChangeEvent, type FormEvent, type KeyboardEvent, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { DndContext, DragOverlay, PointerSensor, pointerWithin, useDroppable, useSensor, useSensors, type Announcements, type DragEndEvent, type DragStartEvent } from '@dnd-kit/core'
import { useReducedMotion } from 'motion/react'
import {
  ArrowLeft, BookOpen, Check, Download, Eye, FilePlus2, FileText, Folder, FolderOpen,
  FolderPlus, Newspaper, Pencil, RotateCw, Search, Trash2, TriangleAlert, Upload, X,
} from 'lucide-react'
import Markdown, { type Components } from 'react-markdown'
import { AppAlert, type AppAlertTone } from '../../components/AppAlert'
import { AppNotificationPortal } from '../../components/AppNotificationPortal'
import { AppNotificationStack } from '../../components/AppNotificationStack'
import { EmptyState } from '../../components/EmptyState'
import { InfoTip } from '../../components/InfoTip'
import { GlassSelect } from '../../components/GlassMenu'
import { NOTE_REMARK_PLUGINS, noteUrlTransform } from '../../lib/noteMarkdown'
import { saveTextFileAs } from '../../lib/saveTextFile'
import { ScreenshotBlocksContext, ScreenshotCodeBlock } from '../vk/AnnotatedFigure'
import { foldScreenshotBlocks } from '../vk/screenshotBlocks'
import {
  INSPIRATION_LIBRARY_EVENT,
  addInspirationFolder,
  addInspirationItem,
  getInspirationLibraryState,
  inspirationKindLabel,
  loadInspirationLibrary,
  makeUniqueInspirationName,
  moveInspirationEntry,
  retryInspirationLibraryLoad,
  saveInspirationLibrary,
  subscribeInspirationLibraryState,
  type InspirationEntryRef,
  type InspirationFolder,
  type InspirationItem,
  type InspirationLibrary,
} from './inspirationLibrary'
import './InspirationLibraryPanel.css'
import { InspirationDragPreview, InspirationFileCard, InspirationFolderCard } from './InspirationLibraryCards'
import { InspirationTrash, prepareThrow, type TrashThrow } from './InspirationTrash'
import { MoveToFolderMenu } from './MoveToFolderMenu'
import { buildInspirationBackup, mergeInspirationLibrary, parseInspirationBackup, readBackupFile } from './inspirationBackup'
import { WechatMarkdownImage } from './WechatMarkdownImage'
import { collectWechatArticle } from './wechatArticle'

type FolderFilter = 'all' | string
type ViewMode = 'edit' | 'read'
type ToastState = { id: number; tone: AppAlertTone; title: string; description?: string }
type PendingDelete = { kind: 'item' | 'folder'; id: string; name: string }
type SearchSuggestion = { kind: 'item' | 'folder'; id: string; label: string; detail: string }
type DragEntry = InspirationEntryRef & { label: string }
type DropTarget = { folderId: string | null }

const dragLabel = (data: unknown) => (data as DragEntry | undefined)?.label ?? ''
const DRAG_ANNOUNCEMENTS: Announcements = {
  onDragStart: ({ active }) => `已拿起“${dragLabel(active.data.current)}”`,
  onDragOver: () => undefined,
  onDragEnd: ({ active, over }) => over ? `已放下“${dragLabel(active.data.current)}”` : `已放回“${dragLabel(active.data.current)}”`,
  onDragCancel: ({ active }) => `已取消拖动“${dragLabel(active.data.current)}”`,
}

function formatDate(value: number): string {
  return new Date(value).toLocaleDateString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' })
}

function fileNameFor(item: InspirationItem): string {
  const base = item.title.trim().replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim() || '灵感笔记'
  return `${base}.${item.format}`
}

function isWebSource(value: string): boolean {
  return /^https?:\/\//i.test(value)
}

// 路径栏里的上级目录:拖到上面就把东西移出当前文件夹。
function CrumbDropTarget({ folderId, disabled, className, ...props }: { folderId: string | null; disabled: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  const { setNodeRef, isOver } = useDroppable({ id: `crumb:${folderId ?? 'root'}`, data: { folderId } satisfies DropTarget, disabled })
  return <button ref={setNodeRef} type="button" className={`${className}${isOver && !disabled ? ' is-drop-target' : ''}`} {...props} />
}

function updateItem(library: InspirationLibrary, itemId: string, patch: Partial<InspirationItem>): InspirationLibrary {
  return {
    ...library,
    items: library.items.map((item) => item.id === itemId ? { ...item, ...patch, updatedAt: Date.now() } : item),
  }
}

export function InspirationLibraryPanel({ baseUrl, onOpenSources, searchRef }: { baseUrl?: string; onOpenSources: () => void; searchRef?: Ref<HTMLInputElement> }) {
  const [library, setLibrary] = useState<InspirationLibrary>(() => loadInspirationLibrary())
  const libraryState = useSyncExternalStore(subscribeInspirationLibraryState, getInspirationLibraryState)
  const [folderFilter, setFolderFilter] = useState<FolderFilter>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [activeSuggestion, setActiveSuggestion] = useState(-1)
  const [folderDraft, setFolderDraft] = useState('')
  const [folderParentDraft, setFolderParentDraft] = useState<string | null>(null)
  const [showFolderForm, setShowFolderForm] = useState(false)
  const [titleDraft, setTitleDraft] = useState('')
  const [contentDraft, setContentDraft] = useState('')
  const [formatDraft, setFormatDraft] = useState<'md' | 'txt'>('md')
  const [viewMode, setViewMode] = useState<ViewMode>('edit')
  const [toast, setToast] = useState<ToastState[]>([])
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null)
  const [articleDialogOpen, setArticleDialogOpen] = useState(false)
  const [articleUrlDraft, setArticleUrlDraft] = useState('')
  const [articleBusy, setArticleBusy] = useState(false)
  const [articleError, setArticleError] = useState('')
  const searchContainerRef = useRef<HTMLDivElement>(null)
  const toastSequenceRef = useRef(0)
  const deleteConfirmRef = useRef<HTMLButtonElement>(null)
  const articleControllerRef = useRef<AbortController | null>(null)
  const importInputRef = useRef<HTMLInputElement>(null)
  const [dragEntry, setDragEntry] = useState<DragEntry | null>(null)
  const dragSensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))
  const reduceMotion = useReducedMotion()
  const listPaneRef = useRef<HTMLElement>(null)
  const [throws, setThrows] = useState<TrashThrow[]>([])
  const throwSequenceRef = useRef(0)

  useEffect(() => () => articleControllerRef.current?.abort(), [])

  useEffect(() => {
    const reload = () => setLibrary(loadInspirationLibrary())
    window.addEventListener(INSPIRATION_LIBRARY_EVENT, reload)
    return () => window.removeEventListener(INSPIRATION_LIBRARY_EVENT, reload)
  }, [])

  useEffect(() => {
    const closeSearch = (event: PointerEvent) => {
      if (!searchContainerRef.current?.contains(event.target as Node)) setSearchOpen(false)
    }
    document.addEventListener('pointerdown', closeSearch)
    return () => document.removeEventListener('pointerdown', closeSearch)
  }, [])

  useEffect(() => {
    if (!pendingDelete) return
    deleteConfirmRef.current?.focus()
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setPendingDelete(null)
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [pendingDelete])

  const selectedItem = library.items.find((item) => item.id === selectedId
    && item.folderId === (folderFilter === 'all' ? null : folderFilter)) ?? null

  useEffect(() => {
    if (!selectedItem) { setSelectedId(null); return }
    setTitleDraft(selectedItem.title)
    setContentDraft(selectedItem.content)
    setFormatDraft(selectedItem.format)
  }, [selectedItem?.id, library.items.length])

  const normalizedQuery = query.trim().toLocaleLowerCase()
  const visibleItems = useMemo(() => library.items.filter((item) => {
    const inFolder = folderFilter === 'all' ? item.folderId === null : item.folderId === folderFilter
    if (!inFolder) return false
    if (!normalizedQuery) return true
    return [item.title, item.content, item.source ?? ''].some((value) => value.toLocaleLowerCase().includes(normalizedQuery))
  }).sort((a, b) => b.updatedAt - a.updatedAt), [folderFilter, library.items, normalizedQuery])

  const visibleFolders = useMemo(() => library.folders.filter((folder) => {
    const parentId = folderFilter === 'all' ? null : folderFilter
    if (folder.parentId !== parentId) return false
    return !normalizedQuery || folder.name.toLocaleLowerCase().includes(normalizedQuery)
  }).sort((a, b) => a.name.localeCompare(b.name)), [folderFilter, library.folders, normalizedQuery])
  const currentFolder = folderFilter === 'all' ? null : library.folders.find((folder) => folder.id === folderFilter) ?? null
  const currentFolderPath = useMemo(() => {
    const path: InspirationFolder[] = []
    let folder = currentFolder
    while (folder) {
      path.unshift(folder)
      const parentId = folder.parentId
      folder = parentId ? library.folders.find((candidate) => candidate.id === parentId) ?? null : null
    }
    return path
  }, [currentFolder, library.folders])

  const searchSuggestions = useMemo<SearchSuggestion[]>(() => {
    if (!normalizedQuery) return []
    const itemSuggestions = library.items
      .filter((item) => [item.title, item.content, item.source ?? ''].some((value) => value.toLocaleLowerCase().includes(normalizedQuery)))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 6)
      .map((item) => ({ kind: 'item' as const, id: item.id, label: item.title || '未命名灵感', detail: `${inspirationKindLabel(item.kind)} · ${formatDate(item.updatedAt)}` }))
    const folderSuggestions = library.folders
      .filter((folder) => folder.name.toLocaleLowerCase().includes(normalizedQuery))
      .slice(0, 4)
      .map((folder) => ({ kind: 'folder' as const, id: folder.id, label: folder.name, detail: '文件夹' }))
    return [...itemSuggestions, ...folderSuggestions].slice(0, 8)
  }, [library.folders, library.items, normalizedQuery])

  // 渲染器引用一变,图片就会重新挂载并再经宿主代理拉一遍,所以只随 baseUrl 重建。
  const markdownComponents = useMemo<Components>(() => ({
    img: ({ src, alt }) => <WechatMarkdownImage baseUrl={baseUrl} src={typeof src === 'string' ? src : undefined} alt={alt} />,
    pre: ScreenshotCodeBlock,
  }), [baseUrl])
  // 收藏的笔记里 ::screenshot 块的原图已内联成 data URL,渲染时不再取图,所以不带任务。
  const folded = useMemo(() => foldScreenshotBlocks(contentDraft || '*还没有内容*'), [contentDraft])
  const screenshots = useMemo(() => ({ blocks: folded.blocks }), [folded.blocks])

  const showToast = (tone: AppAlertTone, title: string, description?: string) => {
    setToast((current) => [{ id: ++toastSequenceRef.current, tone, title, description }, ...current])
  }

  const persist = (next: InspirationLibrary, success?: { title: string; description?: string }): boolean => {
    if (!saveInspirationLibrary(next)) {
      showToast('error', '保存失败', '灵感库还没有读取完成，请稍后重试')
      return false
    }
    setLibrary(loadInspirationLibrary())
    if (success) showToast('success', success.title, success.description)
    return true
  }

  const createNote = () => {
    const item = addInspirationItem({
      title: '未命名灵感',
      content: '',
      kind: 'note',
      format: 'md',
      folderId: folderFilter === 'all' ? null : folderFilter,
    })
    if (!item) {
      showToast('error', '创建笔记失败', '灵感库还没有读取完成，请稍后重试')
      return
    }
    setLibrary(loadInspirationLibrary())
    setSelectedId(item.id)
    setViewMode('edit')
    showToast('success', '已新建笔记', '可以开始记录你的想法了')
  }

  const openArticleDialog = () => {
    setArticleUrlDraft('')
    setArticleError('')
    setArticleDialogOpen(true)
  }

  const closeArticleDialog = () => {
    articleControllerRef.current?.abort()
    articleControllerRef.current = null
    setArticleBusy(false)
    setArticleDialogOpen(false)
  }

  const collectArticle = async (event: FormEvent) => {
    event.preventDefault()
    articleControllerRef.current?.abort()
    const controller = new AbortController()
    articleControllerRef.current = controller
    setArticleBusy(true)
    setArticleError('')
    try {
      const { item, created } = await collectWechatArticle(baseUrl, articleUrlDraft, controller.signal, folderFilter === 'all' ? null : folderFilter)
      if (controller.signal.aborted) return
      setLibrary(loadInspirationLibrary())
      setFolderFilter(item.folderId ?? 'all')
      setSelectedId(item.id)
      setViewMode('read')
      setArticleDialogOpen(false)
      showToast(created ? 'success' : 'info', created ? '已存入灵感库' : '这篇文章已在灵感库中', item.title)
    } catch (error) {
      if (controller.signal.aborted) return
      setArticleError(error instanceof Error ? error.message : '添加公众号文章失败')
    } finally {
      if (articleControllerRef.current === controller) {
        articleControllerRef.current = null
        setArticleBusy(false)
      }
    }
  }

  const openFolderForm = (parentId: string | null = folderFilter === 'all' ? null : folderFilter) => {
    if (showFolderForm && folderParentDraft === parentId) {
      setShowFolderForm(false)
      return
    }
    setFolderParentDraft(parentId)
    setFolderDraft('')
    setShowFolderForm(true)
  }

  const createFolder = (event: FormEvent) => {
    event.preventDefault()
    if (!folderDraft.trim()) {
      showToast('warning', '请输入文件夹名称')
      return
    }
    const folder = addInspirationFolder(folderDraft, folderParentDraft)
    if (!folder) {
      showToast('error', '创建文件夹失败', '灵感库还没有读取完成，请稍后重试')
      return
    }
    setLibrary(loadInspirationLibrary())
    setFolderFilter(folder.id)
    setFolderDraft('')
    setShowFolderForm(false)
    showToast('success', `已创建文件夹“${folder.name}”`)
  }

  const selectedIsDirty = selectedItem !== null && (
    (titleDraft.trim() || '未命名灵感') !== selectedItem.title
    || contentDraft !== selectedItem.content
    || formatDraft !== selectedItem.format
  )

  const saveSelected = (): boolean => {
    if (!selectedItem) return false
    const folderId = selectedItem.folderId
    const occupiedNames = [
      ...library.items.filter((item) => item.id !== selectedItem.id && item.folderId === folderId).map((item) => item.title),
      ...library.folders.filter((folder) => folder.parentId === folderId).map((folder) => folder.name),
    ]
    const title = makeUniqueInspirationName(titleDraft, occupiedNames, '未命名灵感')
    const next = updateItem(library, selectedItem.id, {
      title,
      content: contentDraft,
      format: formatDraft,
    })
    const saved = persist(next, { title: `已保存“${title}”` })
    if (saved) {
      const persisted = loadInspirationLibrary().items.find((item) => item.id === selectedItem.id)
      if (persisted) setTitleDraft(persisted.title)
    }
    return saved
  }

  const folderLabel = (source: InspirationLibrary, folderId: string | null) =>
    folderId === null ? '灵感库' : source.folders.find((folder) => folder.id === folderId)?.name ?? '文件夹'

  const moveEntry = (source: InspirationLibrary, entry: InspirationEntryRef, targetFolderId: string | null): boolean => {
    const moved = moveInspirationEntry(source, entry, targetFolderId)
    if (!moved) return false
    const name = entry.kind === 'item'
      ? source.items.find((item) => item.id === entry.id)?.title
      : source.folders.find((folder) => folder.id === entry.id)?.name
    return persist(moved.library, {
      title: `已把“${name}”移到“${folderLabel(source, targetFolderId)}”`,
      description: moved.renamedTo ? `目标里有同名的，已改名为“${moved.renamedTo}”` : undefined,
    })
  }

  // 只改所在位置,标题和正文里还没保存的修改留在草稿里。
  const moveSelected = (source: InspirationLibrary, targetFolderId: string | null): boolean => {
    if (!selectedItem) return false
    const titleWasClean = (titleDraft.trim() || '未命名灵感') === selectedItem.title
    if (!moveEntry(source, { kind: 'item', id: selectedItem.id }, targetFolderId)) return false
    setFolderFilter(targetFolderId ?? 'all')
    const moved = loadInspirationLibrary().items.find((item) => item.id === selectedItem.id)
    if (moved && titleWasClean) setTitleDraft(moved.title)
    return true
  }

  const moveSelectedToNewFolder = (name: string): boolean => {
    if (!selectedItem) return false
    const folder = addInspirationFolder(name, selectedItem.folderId)
    if (!folder) {
      showToast('error', '创建文件夹失败', '灵感库还没有读取完成，请稍后重试')
      return false
    }
    return moveSelected(loadInspirationLibrary(), folder.id)
  }

  const leaveEditor = (nextView?: () => void): boolean => {
    if (selectedIsDirty && !saveSelected()) return false
    setSelectedId(null)
    nextView?.()
    return true
  }

  const dropDisabled = (folderId: string | null) => !dragEntry || moveInspirationEntry(library, dragEntry, folderId) === null

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    setDragEntry(null)
    const entry = active.data.current as DragEntry | undefined
    const target = over?.data.current as DropTarget | undefined
    if (entry && target) moveEntry(library, entry, target.folderId)
  }

  const requestDeleteSelected = () => {
    if (selectedItem) setPendingDelete({ kind: 'item', id: selectedItem.id, name: selectedItem.title || '未命名灵感' })
  }

  // 卡片揉成纸团扔进回收站:先量好、复制好,保存后它就从网格里消失了
  const deleteItemNow = (itemId: string, card: HTMLElement | null) => {
    const item = library.items.find((candidate) => candidate.id === itemId)
    if (!item) return
    const thrown = card?.isConnected && !reduceMotion ? prepareThrow(card) : null
    const next = { ...library, items: library.items.filter((candidate) => candidate.id !== itemId) }
    if (!persist(next, { title: `已删除笔记“${item.title || '未命名灵感'}”` }) || !thrown) return
    setThrows((current) => [...current, { id: ++throwSequenceRef.current, ...thrown }])
  }

  const requestDeleteFolder = (folderId: string) => {
    const folder = library.folders.find((item) => item.id === folderId)
    if (folder) setPendingDelete({ kind: 'folder', id: folder.id, name: folder.name })
  }

  const confirmDelete = () => {
    if (!pendingDelete) return
    if (pendingDelete.kind === 'item') {
      const next = { ...library, items: library.items.filter((item) => item.id !== pendingDelete.id) }
      if (!persist(next, { title: `已删除笔记“${pendingDelete.name}”` })) return
      setSelectedId(null)
      setPendingDelete(null)
      return
    }

    const folder = library.folders.find((item) => item.id === pendingDelete.id)
    if (!folder) {
      setPendingDelete(null)
      return
    }
    const parentId = folder.parentId
    const now = Date.now()
    const remainingFolders = library.folders.filter((item) => item.id !== folder.id)
    const remainingItems = library.items
    const occupiedNames = [
      ...remainingFolders.filter((item) => item.parentId === parentId).map((item) => item.name),
      ...remainingItems.filter((item) => item.folderId === parentId).map((item) => item.title),
    ]
    const movedFolders = remainingFolders
      .filter((item) => item.parentId === folder.id)
      .sort((a, b) => a.createdAt - b.createdAt)
    const movedItems = remainingItems
      .filter((item) => item.folderId === folder.id)
      .sort((a, b) => a.createdAt - b.createdAt)
    const movedNames = new Map<string, string>()
    for (const movedFolder of movedFolders) {
      const name = makeUniqueInspirationName(movedFolder.name, occupiedNames, '未命名文件夹')
      occupiedNames.push(name)
      movedNames.set(movedFolder.id, name)
    }
    for (const movedItem of movedItems) {
      const title = makeUniqueInspirationName(movedItem.title, occupiedNames, '未命名灵感')
      occupiedNames.push(title)
      movedNames.set(movedItem.id, title)
    }
    const next: InspirationLibrary = {
      ...library,
      folders: remainingFolders
        .map((item) => item.parentId === folder.id
          ? { ...item, name: movedNames.get(item.id) ?? item.name, parentId }
          : item),
      items: remainingItems.map((item) => item.folderId === folder.id
        ? { ...item, title: movedNames.get(item.id) ?? item.title, folderId: parentId, updatedAt: now }
        : item),
    }
    if (!persist(next, { title: `已删除文件夹“${folder.name}”`, description: '其中的笔记和子文件夹已移到上一级' })) return
    setFolderFilter(parentId ?? 'all')
    setPendingDelete(null)
  }

  const exportSelected = async () => {
    if (!selectedItem) return
    const fileName = fileNameFor({ ...selectedItem, title: titleDraft, format: formatDraft })
    try {
      const saved = await saveTextFileAs(fileName, contentDraft)
      if (saved) showToast('success', `已导出“${fileName}”`)
    } catch {
      showToast('error', '导出失败', '请重试或检查文件保存权限')
    }
  }

  const exportAll = async () => {
    const current = loadInspirationLibrary()
    const { fileName, content } = buildInspirationBackup(current)
    try {
      const saved = await saveTextFileAs(fileName, content)
      if (saved) showToast('success', `已导出“${fileName}”`, `${current.items.length} 条灵感 · ${current.folders.length} 个文件夹`)
    } catch {
      showToast('error', '导出失败', '请重试或检查文件保存权限')
    }
  }

  const importBackup = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const { library: incoming, invalid } = parseInspirationBackup(await readBackupFile(file))
      const { library: merged, imported, skipped } = mergeInspirationLibrary(loadInspirationLibrary(), incoming)
      if (imported > 0 && !saveInspirationLibrary(merged)) {
        showToast('error', '导入失败', '灵感库还没有读取完成，请稍后重试')
        return
      }
      setLibrary(loadInspirationLibrary())
      showToast(imported > 0 ? 'success' : 'info', `导入 ${imported} 条，跳过 ${skipped} 条重复`, invalid > 0 ? `另有 ${invalid} 条格式无效，已忽略` : undefined)
    } catch (error) {
      showToast('error', '导入失败', error instanceof Error ? error.message : '无法读取这个文件')
    }
  }

  const selectSuggestion = (suggestion: SearchSuggestion) => {
    const item = suggestion.kind === 'item' ? library.items.find((candidate) => candidate.id === suggestion.id) : null
    const changedView = leaveEditor(() => {
      if (suggestion.kind === 'folder') {
        setFolderFilter(suggestion.id)
      } else if (item) {
        setFolderFilter(item.folderId ?? 'all')
        setSelectedId(item.id)
      }
    })
    if (!changedView) return
    setQuery('')
    setSearchOpen(false)
    setActiveSuggestion(-1)
  }

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      setSearchOpen(false)
      setActiveSuggestion(-1)
      return
    }
    if (!searchOpen || searchSuggestions.length === 0) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveSuggestion((index) => Math.min(index + 1, searchSuggestions.length - 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveSuggestion((index) => Math.max(index - 1, 0))
    } else if (event.key === 'Enter' && activeSuggestion >= 0) {
      event.preventDefault()
      selectSuggestion(searchSuggestions[activeSuggestion])
    }
  }

  const hasContent = library.items.length > 0 || library.folders.length > 0
  const listCount = visibleItems.length + visibleFolders.length
  const dialogTitleId = 'inspiration-delete-dialog-title'
  const articleDialogTitleId = 'inspiration-article-dialog-title'

  return (
    <div data-testid="inspiration-library" className="inspiration-library-page">
      {toast.length > 0 && (
        <AppNotificationPortal>
          <AppNotificationStack onOverflow={(count) => setToast((current) => current.slice(0, Math.max(1, current.length - count)))}>
          {toast.map((entry) => <AppAlert
            key={entry.id}
            testId="inspiration-library-toast"
            className="inspiration-library-toast"
            tone={entry.tone}
            title={entry.title}
            description={entry.description}
            durationMs={3200}
            onExpire={() => setToast((current) => current.filter((item) => item.id !== entry.id))}
            onClose={() => setToast((current) => current.filter((item) => item.id !== entry.id))}
          />)}
          </AppNotificationStack>
        </AppNotificationPortal>
      )}

      <input
        ref={importInputRef}
        type="file"
        accept=".json,application/json"
        hidden
        data-testid="inspiration-import-input"
        aria-label="选择灵感库备份文件"
        onChange={(event) => { void importBackup(event) }}
      />

      <header className="inspiration-library-header">
        <div className="inspiration-library-heading">
          <h1>灵感库</h1>
        </div>
        <div className="inspiration-library-header-actions">
          <div className="inspiration-library-switch" role="group" aria-label="灵感工作区">
            <button type="button" data-testid="inspiration-library-tab" aria-pressed="true" title="查看灵感库">
              <FolderOpen size={15} aria-hidden="true" />灵感库
            </button>
            <button type="button" data-testid="inspiration-sources-tab" aria-pressed="false" onClick={onOpenSources} title="获取新的灵感">
              <BookOpen size={15} aria-hidden="true" />灵感来源
            </button>
          </div>
          <div ref={searchContainerRef} className="inspiration-library-search-wrap">
            <label className="inspiration-library-search">
              <Search size={16} aria-hidden="true" />
              <input
                ref={searchRef}
                data-testid="nav-search"
                data-library-search
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={searchOpen}
                aria-controls="inspiration-search-listbox"
                aria-activedescendant={activeSuggestion >= 0 ? `inspiration-search-option-${activeSuggestion}` : undefined}
                value={query}
                onFocus={() => setSearchOpen(true)}
                onChange={(event) => {
                  setQuery(event.target.value)
                  setSearchOpen(true)
                  setActiveSuggestion(-1)
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder="搜索灵感"
                aria-label="搜索灵感"
              />
              {query && <button type="button" aria-label="清除搜索" title="清除搜索" onClick={() => { setQuery(''); setSearchOpen(false); setActiveSuggestion(-1) }}><X size={14} /></button>}
            </label>
            {searchOpen && normalizedQuery && (
              <div id="inspiration-search-listbox" className="inspiration-library-search-listbox" role="listbox" aria-label="搜索建议">
                {searchSuggestions.length > 0 ? searchSuggestions.map((suggestion, index) => (
                  <div
                    key={`${suggestion.kind}-${suggestion.id}`}
                    id={`inspiration-search-option-${index}`}
                    role="option"
                    aria-selected={index === activeSuggestion}
                    className={index === activeSuggestion ? 'is-active' : ''}
                    onMouseDown={(event) => { event.preventDefault(); selectSuggestion(suggestion) }}
                    onClick={() => selectSuggestion(suggestion)}
                  >
                    {suggestion.kind === 'folder' ? <Folder size={14} aria-hidden="true" /> : <FileText size={14} aria-hidden="true" />}
                    <span><strong>{suggestion.label}</strong><small>{suggestion.detail}</small></span>
                  </div>
                )) : <EmptyState className="inspiration-library-search-empty" icon={<Search size={18} />} title="没有匹配的建议" />}
              </div>
            )}
          </div>
        </div>
      </header>

      {libraryState.saveFailed && (
        <AppAlert
          tone="warning"
          role="alert"
          testId="inspiration-library-save-error"
          title="灵感库没能保存到本机文件，稍后会自动重试"
          description="修改仍保留在当前窗口里，请先不要关闭爪爪。"
        />
      )}

      <DndContext
        sensors={dragSensors}
        collisionDetection={pointerWithin}
        accessibility={{ announcements: DRAG_ANNOUNCEMENTS }}
        onDragStart={({ active }: DragStartEvent) => setDragEntry((active.data.current as DragEntry | undefined) ?? null)}
        onDragEnd={handleDragEnd}
        onDragCancel={() => setDragEntry(null)}
      >
      {hasContent && (
        <nav className="inspiration-library-breadcrumb-bar" aria-label="文件夹路径">
          {folderFilter === 'all' && !selectedItem
            ? <span data-testid="inspiration-breadcrumb-root" className="inspiration-library-breadcrumb-label is-current" aria-current="page" title="灵感库">灵感库</span>
            : <CrumbDropTarget folderId={null} disabled={dropDisabled(null)} data-testid="inspiration-breadcrumb-root" className="inspiration-library-breadcrumb-label" title="灵感库" onClick={() => leaveEditor(() => setFolderFilter('all'))}>灵感库</CrumbDropTarget>}
          {currentFolderPath.map((folder) => {
            const isCurrent = folder.id === folderFilter
            return (
              <span key={`top-crumb-${folder.id}`} className="inspiration-library-breadcrumb-segment">
                <span className="inspiration-library-breadcrumb-separator" aria-hidden="true">›</span>
                {isCurrent && !selectedItem
                  ? <span className="inspiration-library-breadcrumb-current"><span data-testid={`inspiration-breadcrumb-${folder.id}`} className="inspiration-library-breadcrumb-label is-current" aria-current="page" title={folder.name}>{folder.name}</span><button type="button" aria-label={`删除文件夹 ${folder.name}`} title="删除当前文件夹" onClick={() => requestDeleteFolder(folder.id)}><Trash2 size={13} /></button></span>
                  : <CrumbDropTarget folderId={folder.id} disabled={dropDisabled(folder.id)} data-testid={`inspiration-breadcrumb-${folder.id}`} className="inspiration-library-breadcrumb-label" title={folder.name} onClick={() => leaveEditor(() => setFolderFilter(folder.id))}>{folder.name}</CrumbDropTarget>}
              </span>
            )
          })}
          {selectedItem && (
            <span className="inspiration-library-breadcrumb-segment">
              <span className="inspiration-library-breadcrumb-separator" aria-hidden="true">›</span>
              <span data-testid="inspiration-breadcrumb-note" className="inspiration-library-breadcrumb-label is-current" aria-current="page" title={titleDraft || '未命名灵感'}>{titleDraft || '未命名灵感'}</span>
            </span>
          )}
        </nav>
      )}

      {libraryState.phase === 'loading' ? (
        <section data-testid="inspiration-library-loading" className="inspiration-library-empty" role="status">
          <div className="inspiration-library-empty-icon"><FolderOpen size={30} aria-hidden="true" /></div>
          <h2>读取中…</h2>
        </section>
      ) : libraryState.phase === 'error' ? (
        <section data-testid="inspiration-library-load-error" className="inspiration-library-empty" role="alert">
          <div className="inspiration-library-empty-icon"><TriangleAlert size={30} aria-hidden="true" /></div>
          <h2>灵感库没能读取<InfoTip label="错误详情"><p>{libraryState.error}</p></InfoTip></h2>
          <div className="inspiration-library-empty-actions">
            <button type="button" className="inspiration-library-primary-action" onClick={retryInspirationLibraryLoad}><RotateCw size={16} aria-hidden="true" />重试</button>
          </div>
        </section>
      ) : (
        <div className="inspiration-library-workspace">
          {!selectedItem ? (
          <section ref={listPaneRef} className="inspiration-library-list-pane" aria-label="灵感列表">
            <div className="inspiration-library-pane-heading">
              <div className="inspiration-library-pane-heading-main">
                <span className="inspiration-library-pane-count">{listCount} 项</span>
              </div>
              <div className="inspiration-library-pane-actions">
                <button type="button" className="inspiration-library-secondary-action" aria-label="导出全部" title="把整个灵感库导出为备份文件" onClick={() => { void exportAll() }}><Download size={15} aria-hidden="true" /></button>
                <button type="button" className="inspiration-library-secondary-action" aria-label="导入" title="从备份文件导入灵感" onClick={() => importInputRef.current?.click()}><Upload size={15} aria-hidden="true" /></button>
                <button type="button" className="inspiration-library-secondary-action" aria-label="添加公众号文章" title="粘贴公众号文章链接，存入灵感库" onClick={openArticleDialog}><Newspaper size={15} aria-hidden="true" /></button>
                <button type="button" className="inspiration-library-secondary-action" aria-label="新建文件夹" title="在当前目录新建文件夹" onClick={() => openFolderForm()}><FolderPlus size={15} aria-hidden="true" /></button>
                <button type="button" className="inspiration-library-primary-action" onClick={createNote}><FilePlus2 size={15} aria-hidden="true" />新建笔记</button>
              </div>
            </div>
            {showFolderForm && (
              <form className="inspiration-library-folder-form" onSubmit={createFolder}>
                <input autoFocus value={folderDraft} onChange={(event) => setFolderDraft(event.target.value)} placeholder="文件夹名称" aria-label="文件夹名称" />
                <button type="submit" aria-label="确认新建文件夹" title="确认"><Check size={14} /></button>
              </form>
            )}
            <div className="inspiration-library-items scroll-fade">
              {listCount === 0 ? (normalizedQuery
                ? <EmptyState className="inspiration-library-no-results" icon={<Search size={22} />} title="没有匹配的灵感" action={{ label: '清除搜索', onClick: () => setQuery('') }} />
                : <EmptyState className="inspiration-library-no-results" icon={<FolderOpen size={22} />} title={hasContent ? '这个文件夹是空的' : '还没有灵感'} action={{ label: '新建笔记', onClick: createNote, testId: 'inspiration-empty-new-note' }} />
              ) : (
                <>
                  {visibleFolders.map((folder) => (
                    <div key={folder.id} className="inspiration-library-folder-item-row">
                      <InspirationFolderCard
                        folder={folder}
                        count={library.items.filter((item) => item.folderId === folder.id).length + library.folders.filter((item) => item.parentId === folder.id).length}
                        paperCount={library.items.filter((item) => item.folderId === folder.id).length}
                        onOpen={() => setFolderFilter(folder.id)}
                        dropDisabled={dropDisabled(folder.id)}
                      />
                      <button type="button" aria-label={`删除文件夹 ${folder.name}`} title="删除文件夹" onClick={() => requestDeleteFolder(folder.id)}><Trash2 size={14} /></button>
                    </div>
                  ))}
                  {visibleItems.map((item) => (
                    <InspirationFileCard key={item.id} item={item} selected={item.id === selectedId} formattedDate={formatDate(item.updatedAt)} onOpen={() => setSelectedId(item.id)} onDelete={(card) => deleteItemNow(item.id, card)} />
                  ))}
                </>
              )}
            </div>
          </section>
          ) : (
          <section className="inspiration-library-editor" aria-label="灵感内容">
              <>
                <div className="inspiration-library-editor-heading">
                  <button type="button" className="inspiration-library-editor-return" title="保存修改并返回当前目录" onClick={() => leaveEditor()}><ArrowLeft size={16} aria-hidden="true" />返回目录</button>
                  <div className="inspiration-library-editor-title"><Pencil size={15} aria-hidden="true" /><input data-testid="inspiration-title-input" value={titleDraft} onChange={(event) => setTitleDraft(event.target.value)} aria-label="灵感标题" /></div>
                  <div className="inspiration-library-editor-actions">
                    <div className="inspiration-library-view-switch" role="group" aria-label="内容视图">
                      <button type="button" aria-pressed={viewMode === 'edit'} onClick={() => setViewMode('edit')} title="编辑"><Pencil size={14} /></button>
                      <button type="button" aria-pressed={viewMode === 'read'} onClick={() => setViewMode('read')} title="阅读"><Eye size={14} /></button>
                    </div>
                    <MoveToFolderMenu
                      folders={library.folders}
                      currentFolderId={selectedItem.folderId}
                      onMove={(folderId) => { moveSelected(library, folderId) }}
                      onMoveToNewFolder={moveSelectedToNewFolder}
                    />
                    <button type="button" aria-label="导出文件" title="导出文件" onClick={() => { void exportSelected() }}><Download size={15} /></button>
                    <button type="button" aria-label="删除灵感" title="删除灵感" onClick={requestDeleteSelected}><Trash2 size={15} /></button>
                  </div>
                </div>
                <div className="inspiration-library-editor-meta">
                  <span>{inspirationKindLabel(selectedItem.kind)}</span>
                  {selectedItem.source && (isWebSource(selectedItem.source)
                    ? <a href={selectedItem.source} target="_blank" rel="noreferrer">打开来源</a>
                    : <span>来源：{selectedItem.source}</span>)}
                  <label>格式
                    <GlassSelect value={formatDraft} onChange={(value) => setFormatDraft(value as 'md' | 'txt')} aria-label="选择文件格式" options={[{ value: 'md', label: 'Markdown' }, { value: 'txt', label: '纯文本' }]} />
                  </label>
                </div>
                {viewMode === 'edit' ? (
                  <textarea data-testid="inspiration-content-input" value={contentDraft} onChange={(event) => setContentDraft(event.target.value)} aria-label="灵感内容" placeholder="写点什么..." />
                ) : (
                  <div data-testid="inspiration-content-preview" className="inspiration-library-preview scroll-fade"><ScreenshotBlocksContext.Provider value={screenshots}><Markdown remarkPlugins={NOTE_REMARK_PLUGINS} components={markdownComponents} skipHtml urlTransform={noteUrlTransform}>{folded.markdown}</Markdown></ScreenshotBlocksContext.Provider></div>
                )}
                <div className="inspiration-library-editor-footer">
                  <span>更新于 {formatDate(selectedItem.updatedAt)}</span>
                  <button type="button" className="inspiration-library-primary-action" onClick={saveSelected}><Check size={15} aria-hidden="true" />保存</button>
                </div>
              </>
          </section>
          )}
        </div>
      )}
      {createPortal(
        <DragOverlay className="inspiration-drag-overlay">
          {dragEntry && <InspirationDragPreview kind={dragEntry.kind} label={dragEntry.label} />}
        </DragOverlay>,
        document.body,
      )}
      </DndContext>

      <InspirationTrash throws={throws} anchor={listPaneRef} onCaught={(id) => setThrows((current) => current.filter((entry) => entry.id !== id))} />

      {hasContent && !selectedItem && <div className="inspiration-library-mobile-add"><button type="button" className="inspiration-library-primary-action" onClick={createNote}><FilePlus2 size={15} />新建笔记</button></div>}

      {articleDialogOpen && (
        <div
          className="inspiration-library-dialog-backdrop"
          data-testid="inspiration-article-dialog-backdrop"
          onClick={(event) => { if (event.target === event.currentTarget) closeArticleDialog() }}
          onKeyDown={(event) => { if (event.key === 'Escape') closeArticleDialog() }}
        >
          <form className="inspiration-library-dialog inspiration-library-article-dialog" role="dialog" aria-modal="true" aria-labelledby={articleDialogTitleId} onSubmit={(event) => { void collectArticle(event) }}>
            <div className="inspiration-library-dialog-heading">
              <h2 id={articleDialogTitleId}>添加公众号文章</h2>
              <button type="button" aria-label="关闭添加文章窗口" title="关闭" onClick={closeArticleDialog}><X size={18} /></button>
            </div>
            <p>粘贴公众号文章链接，抓取正文后存入灵感库。</p>
            <input autoFocus value={articleUrlDraft} onChange={(event) => setArticleUrlDraft(event.target.value)} placeholder="https://mp.weixin.qq.com/s/…" aria-label="公众号文章链接" disabled={articleBusy} />
            {articleError && <p role="alert" className="inspiration-library-article-error">{articleError}</p>}
            <div className="inspiration-library-dialog-actions">
              <button type="button" className="inspiration-library-secondary-action" onClick={closeArticleDialog}>取消</button>
              <button type="submit" className="inspiration-library-primary-action" disabled={articleBusy || !articleUrlDraft.trim()}>{articleBusy ? '抓取中…' : '添加'}</button>
            </div>
          </form>
        </div>
      )}

      {pendingDelete && (
        <div
          className="inspiration-library-dialog-backdrop"
          data-testid="inspiration-delete-dialog-backdrop"
          onClick={(event) => { if (event.target === event.currentTarget) setPendingDelete(null) }}
        >
          <section className="inspiration-library-dialog" role="dialog" aria-modal="true" aria-labelledby={dialogTitleId}>
            <div className="inspiration-library-dialog-heading">
              <h2 id={dialogTitleId}>{pendingDelete.kind === 'item' ? '删除笔记？' : '删除文件夹？'}</h2>
              <button type="button" aria-label="关闭确认窗口" title="关闭" onClick={() => setPendingDelete(null)}><X size={18} /></button>
            </div>
            <p>将删除“{pendingDelete.name}”。</p>
            <p className="inspiration-library-dialog-detail">{pendingDelete.kind === 'folder' ? '其中的笔记和子文件夹会移到上一级。' : '删除后无法从灵感库中恢复。'}</p>
            <div className="inspiration-library-dialog-actions">
              <button type="button" className="inspiration-library-secondary-action" onClick={() => setPendingDelete(null)}>取消</button>
              <button ref={deleteConfirmRef} type="button" className="inspiration-library-danger-action" onClick={confirmDelete}>删除</button>
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
