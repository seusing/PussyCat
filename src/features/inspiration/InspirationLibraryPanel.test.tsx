import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { saveTextFileAs } from '../../lib/saveTextFile'
import { WECHAT_ARTICLE_PAGE } from '../../testing/wechatArticleFixture'
import * as library from './inspirationLibrary'
import { INSPIRATION_LIBRARY_EVENT, addInspirationFolder, addInspirationItem, loadInspirationLibrary } from './inspirationLibrary'
import { InspirationLibraryPanel } from './InspirationLibraryPanel'

vi.mock('../../lib/saveTextFile', () => ({ saveTextFileAs: vi.fn() }))

// 「减少动效」由 motion 读系统设置;测试里按用例切换
const motionPreference = vi.hoisted(() => ({ reduced: false }))
vi.mock('motion/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('motion/react')>()),
  useReducedMotion: () => motionPreference.reduced,
}))

beforeEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('灵感库', () => {
  it('空库只有一句话和「新建笔记」,灵感来源从顶部切换进入', async () => {
    const onOpenSources = vi.fn()
    render(<InspirationLibraryPanel onOpenSources={onOpenSources} />)

    const empty = screen.getByRole('status', { name: '还没有灵感' })
    expect(within(empty).getAllByRole('button')).toHaveLength(1)
    expect(within(empty).getByTestId('inspiration-empty-new-note')).toHaveTextContent('新建笔记')
    await userEvent.click(screen.getByTestId('inspiration-sources-tab'))
    expect(onOpenSources).toHaveBeenCalledTimes(1)
  })

  it('新建笔记、编辑内容并保存到本地库', async () => {
    render(<InspirationLibraryPanel onOpenSources={() => {}} />)

    await userEvent.click(screen.getByTestId('inspiration-empty-new-note'))
    const title = await screen.findByTestId('inspiration-title-input')
    const content = screen.getByTestId('inspiration-content-input')
    await userEvent.clear(title)
    await userEvent.type(title, '我的灵感')
    await userEvent.clear(content)
    await userEvent.type(content, '## 一个想法')
    await userEvent.click(screen.getByRole('combobox', { name: '选择文件格式' }))
    await userEvent.click(screen.getByRole('option', { name: '纯文本' }))
    await userEvent.click(screen.getByRole('button', { name: '保存' }))

    const saved = loadInspirationLibrary()
    expect(saved.items).toHaveLength(1)
    expect(saved.items[0]).toMatchObject({ title: '我的灵感', content: '## 一个想法', format: 'txt', kind: 'note' })
    await userEvent.click(screen.getByRole('button', { name: '返回目录' }))
    expect(screen.getByTestId(`inspiration-item-${saved.items[0].id}`)).toHaveTextContent('我的灵感')
  })

  it('新建笔记以空正文开始并可保存为空正文', async () => {
    render(<InspirationLibraryPanel onOpenSources={() => {}} />)

    await userEvent.click(screen.getByTestId('inspiration-empty-new-note'))
    const content = await screen.findByTestId('inspiration-content-input')
    expect(content).toHaveValue('')
    expect(content).toHaveAttribute('placeholder', '写点什么...')

    await userEvent.click(screen.getByRole('button', { name: '保存' }))

    const saved = loadInspirationLibrary()
    expect(saved.items).toHaveLength(1)
    expect(saved.items[0]).toMatchObject({ title: '未命名灵感', content: '' })
    expect(saved.items[0].content).not.toContain('# 未命名灵感')
  })

  it('只创建文件夹时也会离开空状态并保留文件夹', async () => {
    render(<InspirationLibraryPanel onOpenSources={() => {}} />)

    await userEvent.click(screen.getByRole('button', { name: /新建文件夹/ }))
    await userEvent.type(screen.getByRole('textbox', { name: '文件夹名称' }), '视频选题')
    await userEvent.click(screen.getByRole('button', { name: '确认新建文件夹' }))

    expect(screen.queryByRole('status', { name: '还没有灵感' })).not.toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: '文件夹路径' })).toHaveTextContent('视频选题')
    expect(loadInspirationLibrary().folders.map((folder) => folder.name)).toEqual(['视频选题'])
  })

  it('文件夹按直属文件数显示零到三张信件', () => {
    const folders = Array.from({ length: 5 }, (_, count) => {
      const folder = addInspirationFolder(`${count} 项文件夹`)!
      for (let index = 0; index < count; index += 1) {
        addInspirationItem({
          title: `${count}-${index}`,
          content: 'content',
          kind: 'note',
          format: 'md',
          folderId: folder.id,
        })
      }
      return folder
    })
    const childOnlyFolder = addInspirationFolder('仅含子文件夹')!
    addInspirationFolder('子文件夹', childOnlyFolder.id)
    render(<InspirationLibraryPanel onOpenSources={() => {}} />)

    for (const [count, expected] of [0, 1, 2, 3, 3].entries()) {
      const card = screen.getByTestId(`inspiration-folder-item-${folders[count].id}`)
      expect(card.querySelectorAll('.inspiration-folder-paper')).toHaveLength(expected)
    }
    const childOnlyCard = screen.getByTestId(`inspiration-folder-item-${childOnlyFolder.id}`)
    expect(childOnlyCard).toHaveTextContent('文件夹 · 1 项')
    expect(childOnlyCard.querySelectorAll('.inspiration-folder-paper')).toHaveLength(0)
  })

  it('显示视频解析和非网址来源，并支持按关键词搜索', async () => {
    const video = addInspirationItem({
      title: '视频结果',
      content: '# 重点内容',
      kind: 'video',
      format: 'md',
      folderId: null,
      source: '视频解析任务',
    })!
    render(<InspirationLibraryPanel onOpenSources={() => {}} />)

    expect(screen.getByTestId(`inspiration-item-${video.id}`)).toHaveTextContent('视频解析')
    await userEvent.click(screen.getByTestId(`inspiration-item-${video.id}`))
    expect(screen.getByText('来源：视频解析任务')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '返回目录' }))
    await userEvent.type(screen.getByTestId('nav-search'), '不存在')
    expect(screen.getByRole('status', { name: '没有匹配的灵感' })).toBeInTheDocument()
  })

  it('根目录只显示不可点击的当前面包屑', () => {
    addInspirationItem({ title: '根目录笔记', content: 'root', kind: 'note', format: 'md', folderId: null })
    render(<InspirationLibraryPanel onOpenSources={() => {}} />)

    const breadcrumb = screen.getByRole('navigation', { name: '文件夹路径' })
    const current = screen.getByTestId('inspiration-breadcrumb-root')
    expect(breadcrumb).toHaveTextContent('灵感库')
    expect(current).toHaveAttribute('aria-current', 'page')
    expect(current).toHaveAttribute('title', '灵感库')
    expect(current.tagName).toBe('SPAN')
    expect(breadcrumb.querySelector('button')).toBeNull()
  })

  it('根目录同时显示笔记和文件夹，并支持进入子文件夹', async () => {
    const parent = addInspirationFolder('选题')!
    const child = addInspirationFolder('短视频', parent.id)!
    const rootNote = addInspirationItem({ title: '根目录笔记', content: 'root', kind: 'note', format: 'md', folderId: null })!
    const childNote = addInspirationItem({ title: '子目录笔记', content: 'child', kind: 'note', format: 'md', folderId: child.id })!
    render(<InspirationLibraryPanel onOpenSources={() => {}} />)

    expect(screen.getByRole('region', { name: '灵感列表' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '灵感内容' })).not.toBeInTheDocument()
    expect(screen.getByTestId(`inspiration-folder-item-${parent.id}`)).toBeInTheDocument()
    expect(screen.getByTestId(`inspiration-item-${rootNote.id}`)).toBeInTheDocument()
    expect(screen.queryByTestId(`inspiration-item-${childNote.id}`)).not.toBeInTheDocument()

    await userEvent.click(screen.getByTestId(`inspiration-folder-item-${parent.id}`))
    expect(screen.getByTestId(`inspiration-folder-item-${child.id}`)).toBeInTheDocument()
    await userEvent.click(screen.getByTestId(`inspiration-folder-item-${child.id}`))
    expect(screen.getByTestId(`inspiration-item-${childNote.id}`)).toBeInTheDocument()
    const rootCrumb = screen.getByTestId('inspiration-breadcrumb-root')
    const parentCrumb = screen.getByTestId(`inspiration-breadcrumb-${parent.id}`)
    const currentCrumb = screen.getByTestId(`inspiration-breadcrumb-${child.id}`)
    expect(rootCrumb).toHaveTextContent('灵感库')
    expect(rootCrumb.tagName).toBe('BUTTON')
    expect(parentCrumb.tagName).toBe('BUTTON')
    expect(currentCrumb).toHaveClass('is-current')
    expect(currentCrumb).toHaveAttribute('aria-current', 'page')
    expect(currentCrumb.tagName).toBe('SPAN')
    expect(screen.queryByRole('button', { name: child.name })).not.toBeInTheDocument()
    await userEvent.click(parentCrumb)
    expect(screen.getByTestId(`inspiration-folder-item-${child.id}`)).toBeInTheDocument()
    expect(screen.getByTestId(`inspiration-breadcrumb-${parent.id}`)).toHaveAttribute('aria-current', 'page')
    expect(screen.queryByText('未分类')).not.toBeInTheDocument()
  })

  it('搜索无结果时使用可复用空状态提示', async () => {
    addInspirationItem({ title: '已有灵感', content: '内容', kind: 'note', format: 'md', folderId: null })
    render(<InspirationLibraryPanel onOpenSources={() => {}} />)

    await userEvent.type(screen.getByRole('combobox', { name: '搜索灵感' }), '不存在')
    expect(screen.getByRole('status', { name: '没有匹配的建议' })).toBeInTheDocument()
    expect(screen.getByRole('status', { name: '没有匹配的灵感' })).toBeInTheDocument()
  })

  it('删除文件夹前要求确认，并把内容移到上一级', async () => {
    const parent = addInspirationFolder('父文件夹')!
    const child = addInspirationFolder('待删除', parent.id)!
    const note = addInspirationItem({ title: '保留笔记', content: 'keep', kind: 'note', format: 'md', folderId: child.id })!
    render(<InspirationLibraryPanel onOpenSources={() => {}} />)

    await userEvent.click(screen.getByTestId(`inspiration-folder-item-${parent.id}`))
    await userEvent.click(screen.getByTestId(`inspiration-folder-item-${child.id}`))
    await userEvent.click(screen.getByRole('button', { name: `删除文件夹 ${child.name}` }))
    expect(screen.getByRole('dialog', { name: '删除文件夹？' })).toBeInTheDocument()
    expect(loadInspirationLibrary().items[0].folderId).toBe(child.id)
    await userEvent.click(screen.getByRole('button', { name: '删除' }))

    const saved = loadInspirationLibrary()
    expect(saved.folders.some((folder) => folder.id === child.id)).toBe(false)
    expect(saved.items.find((item) => item.id === note.id)?.folderId).toBe(parent.id)
  })

  it('删除文件夹移回上一级时也为冲突名称追加后缀', async () => {
    const parent = addInspirationFolder('目标目录')!
    const child = addInspirationFolder('待移除', parent.id)!
    const existing = addInspirationItem({ title: '同名', content: 'existing', kind: 'note', format: 'md', folderId: parent.id })!
    const moved = addInspirationItem({ title: '同名', content: 'moved', kind: 'note', format: 'md', folderId: child.id })!
    render(<InspirationLibraryPanel onOpenSources={() => {}} />)

    await userEvent.click(screen.getByTestId(`inspiration-folder-item-${parent.id}`))
    await userEvent.click(screen.getByTestId(`inspiration-folder-item-${child.id}`))
    await userEvent.click(screen.getByRole('button', { name: `删除文件夹 ${child.name}` }))
    await userEvent.click(screen.getByRole('button', { name: '删除' }))

    const saved = loadInspirationLibrary()
    expect(saved.items.find((item) => item.id === existing.id)?.title).toBe('同名')
    expect(saved.items.find((item) => item.id === moved.id)?.title).toBe('同名(1)')
  })

  it('搜索建议支持键盘选中灵感', async () => {
    const item = addInspirationItem({ title: '键盘搜索目标', content: '内容', kind: 'note', format: 'md', folderId: null })!
    render(<InspirationLibraryPanel onOpenSources={() => {}} />)

    const search = screen.getByRole('combobox', { name: '搜索灵感' })
    await userEvent.type(search, '键盘搜索')
    expect(screen.getByRole('listbox', { name: '搜索建议' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /键盘搜索目标/ })).toBeInTheDocument()
    await userEvent.keyboard('{ArrowDown}{Enter}')
    expect(search).toHaveValue('')
    expect(screen.getByTestId('inspiration-title-input')).toHaveValue(item.title)
    expect(screen.queryByRole('region', { name: '灵感列表' })).not.toBeInTheDocument()
  })

  it('打开笔记时隐藏目录，返回后保存草稿并恢复同一目录', async () => {
    const folder = addInspirationFolder('当前目录')!
    const item = addInspirationItem({ title: '目录内笔记', content: '原内容', kind: 'note', format: 'md', folderId: folder.id })!
    render(<InspirationLibraryPanel onOpenSources={() => {}} />)

    await userEvent.click(screen.getByTestId(`inspiration-folder-item-${folder.id}`))
    await userEvent.click(screen.getByTestId(`inspiration-item-${item.id}`))
    expect(screen.queryByRole('region', { name: '灵感列表' })).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: '灵感内容' })).toBeInTheDocument()
    await userEvent.clear(screen.getByTestId('inspiration-content-input'))
    await userEvent.type(screen.getByTestId('inspiration-content-input'), '返回时保存')
    const returnButton = screen.getByRole('button', { name: '返回目录' })
    expect(returnButton).toHaveAttribute('title', '保存修改并返回当前目录')
    await userEvent.click(returnButton)

    expect(screen.getByRole('region', { name: '灵感列表' })).toBeInTheDocument()
    expect(screen.getByTestId(`inspiration-item-${item.id}`)).toBeInTheDocument()
    expect(screen.getByTestId(`inspiration-breadcrumb-${folder.id}`)).toHaveAttribute('aria-current', 'page')
    expect(loadInspirationLibrary().items.find((candidate) => candidate.id === item.id)?.content).toBe('返回时保存')
  })

  it('未修改时返回目录不会重复保存或更新时间', async () => {
    const item = addInspirationItem({ title: '无需保存', content: '内容', kind: 'note', format: 'md', folderId: null })!
    const changed = vi.fn()
    window.addEventListener(INSPIRATION_LIBRARY_EVENT, changed)
    render(<InspirationLibraryPanel onOpenSources={() => {}} />)

    await userEvent.click(screen.getByTestId(`inspiration-item-${item.id}`))
    await userEvent.click(screen.getByRole('button', { name: '返回目录' }))
    window.removeEventListener(INSPIRATION_LIBRARY_EVENT, changed)

    expect(changed).not.toHaveBeenCalled()
    expect(loadInspirationLibrary().items[0].updatedAt).toBe(item.updatedAt)
  })

  it('编辑为已存在名称时自动追加后缀并同步编辑框', async () => {
    const first = addInspirationItem({ title: '已有名称', content: 'one', kind: 'note', format: 'md', folderId: null })!
    const second = addInspirationItem({ title: '另一个名称', content: 'two', kind: 'note', format: 'md', folderId: null })!
    render(<InspirationLibraryPanel onOpenSources={() => {}} />)

    await userEvent.click(screen.getByTestId(`inspiration-item-${second.id}`))
    const title = screen.getByTestId('inspiration-title-input')
    await userEvent.clear(title)
    await userEvent.type(title, first.title)
    await userEvent.click(screen.getByRole('button', { name: '保存' }))

    expect(title).toHaveValue('已有名称(1)')
    expect(loadInspirationLibrary().items.map((item) => item.title).sort()).toEqual(['已有名称', '已有名称(1)'])
  })

  it('返回时保存失败会保留编辑器和草稿', async () => {
    const item = addInspirationItem({ title: '保存失败', content: '原内容', kind: 'note', format: 'md', folderId: null })!
    vi.spyOn(library, 'saveInspirationLibrary').mockReturnValue(false)
    render(<InspirationLibraryPanel onOpenSources={() => {}} />)
    await userEvent.click(screen.getByTestId(`inspiration-item-${item.id}`))
    await userEvent.clear(screen.getByTestId('inspiration-content-input'))
    await userEvent.type(screen.getByTestId('inspiration-content-input'), '尚未落盘的草稿')

    await userEvent.click(screen.getByRole('button', { name: '返回目录' }))

    expect(screen.getByRole('region', { name: '灵感内容' })).toBeInTheDocument()
    expect(screen.getByTestId('inspiration-content-input')).toHaveValue('尚未落盘的草稿')
    expect(loadInspirationLibrary().items[0].content).toBe('原内容')
    expect(screen.getByTestId('inspiration-library-toast')).toHaveTextContent('保存失败')
  })

  it('删除当前笔记后返回目录且不自动打开其他笔记', async () => {
    const first = addInspirationItem({ title: '第一条', content: 'one', kind: 'note', format: 'md', folderId: null })!
    const second = addInspirationItem({ title: '第二条', content: 'two', kind: 'note', format: 'md', folderId: null })!
    render(<InspirationLibraryPanel onOpenSources={() => {}} />)

    await userEvent.click(screen.getByTestId(`inspiration-item-${first.id}`))
    await userEvent.click(screen.getByRole('button', { name: '删除灵感' }))
    await userEvent.click(screen.getByRole('button', { name: '删除' }))

    expect(screen.getByRole('region', { name: '灵感列表' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '灵感内容' })).not.toBeInTheDocument()
    expect(screen.getByTestId(`inspiration-item-${second.id}`)).toBeInTheDocument()
  })

  it('文件卡原位确认后直接持久化删除，不打开编辑器或二次弹窗', async () => {
    const item = addInspirationItem({ title: '卡片删除', content: 'one', kind: 'note', format: 'md', folderId: null })!
    render(<InspirationLibraryPanel onOpenSources={() => {}} />)

    await userEvent.click(screen.getByRole('button', { name: '删除笔记 卡片删除' }))
    expect(await screen.findByRole('button', { name: '确认删除 卡片删除' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '灵感内容' })).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '确认删除 卡片删除' }))

    // 对勾画完才删;删的同时卡片揉成纸团扔进回收站,回收站接住后淡出
    await waitFor(() => expect(loadInspirationLibrary().items.some((candidate) => candidate.id === item.id)).toBe(false), { timeout: 2000 })
    expect(screen.queryByTestId(`inspiration-item-${item.id}`)).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    const layer = screen.getByTestId('inspiration-trash-layer')
    expect(layer.querySelector('.crumple-toss')).not.toBeNull()
    expect(layer.querySelector('.inspiration-trash')).not.toBeNull()
    await waitFor(() => expect(layer.querySelector('.crumple-toss, .inspiration-trash')).toBeNull(), { timeout: 4000 })
  })

  it('减少动效时确认后立刻删除,不揉纸团、不出现回收站', async () => {
    motionPreference.reduced = true
    try {
      const item = addInspirationItem({ title: '安静删除', content: 'one', kind: 'note', format: 'md', folderId: null })!
      render(<InspirationLibraryPanel onOpenSources={() => {}} />)

      await userEvent.click(screen.getByRole('button', { name: '删除笔记 安静删除' }))
      await userEvent.click(screen.getByRole('button', { name: '确认删除 安静删除' }))

      expect(loadInspirationLibrary().items.some((candidate) => candidate.id === item.id)).toBe(false)
      expect(screen.queryByTestId(`inspiration-item-${item.id}`)).not.toBeInTheDocument()
      expect(screen.getByTestId('inspiration-trash-layer')).toBeEmptyDOMElement()
    } finally {
      motionPreference.reduced = false
    }
  })

  it('编辑时面包屑以笔记为当前位置，并可保存后返回目录', async () => {
    const folder = addInspirationFolder('面包屑目录')!
    const item = addInspirationItem({ title: '面包屑笔记', content: 'before', kind: 'note', format: 'md', folderId: folder.id })!
    render(<InspirationLibraryPanel onOpenSources={() => {}} />)
    await userEvent.click(screen.getByTestId(`inspiration-folder-item-${folder.id}`))
    await userEvent.click(screen.getByTestId(`inspiration-item-${item.id}`))
    await userEvent.clear(screen.getByTestId('inspiration-content-input'))
    await userEvent.type(screen.getByTestId('inspiration-content-input'), 'after')

    expect(screen.getByTestId('inspiration-breadcrumb-note')).toHaveAttribute('aria-current', 'page')
    expect(screen.getByTestId(`inspiration-breadcrumb-${folder.id}`).tagName).toBe('BUTTON')
    await userEvent.click(screen.getByTestId(`inspiration-breadcrumb-${folder.id}`))

    expect(screen.getByRole('region', { name: '灵感列表' })).toBeInTheDocument()
    expect(loadInspirationLibrary().items.find((candidate) => candidate.id === item.id)?.content).toBe('after')
  })

  it('空文件夹给出「新建笔记」,搜索为空时给出「清除搜索」', async () => {
    const folder = addInspirationFolder('空目录')!
    render(<InspirationLibraryPanel onOpenSources={() => {}} />)
    await userEvent.click(screen.getByTestId(`inspiration-folder-item-${folder.id}`))
    expect(within(screen.getByRole('status', { name: '这个文件夹是空的' })).getByRole('button')).toHaveTextContent('新建笔记')

    await userEvent.type(screen.getByRole('combobox', { name: '搜索灵感' }), '无结果')
    const noMatch = screen.getByRole('status', { name: '没有匹配的灵感' })
    await userEvent.click(within(noMatch).getByRole('button', { name: '清除搜索' }))
    expect(screen.getByRole('combobox', { name: '搜索灵感' })).toHaveValue('')
  })

  it('可以从编辑器导出当前草稿', async () => {
    const item = addInspirationItem({ title: '导出笔记', content: '导出内容', kind: 'note', format: 'md', folderId: null })!
    vi.mocked(saveTextFileAs).mockResolvedValue(true)
    render(<InspirationLibraryPanel onOpenSources={() => {}} />)
    await userEvent.click(screen.getByTestId(`inspiration-item-${item.id}`))

    await userEvent.click(screen.getByRole('button', { name: '导出文件' }))

    expect(saveTextFileAs).toHaveBeenCalledWith('导出笔记.md', '导出内容')
  })

  it('阅读视图渲染 GFM 表格和内联配图,不显示 YAML 头与 HTML 注释', async () => {
    const content = [
      '---', 'source_id: abc123', '---', '',
      '# 装修笔记', '',
      '- 接缝要留 2mm <!-- claim_id: c_01 -->',
      '  ![接缝特写（01:23）](data:image/jpeg;base64,/9j/4AAQ)', '',
      '| 观察什么 | 视频怎么看 |', '| --- | --- |', '| 报价单 | 先看有没有漏项 |',
    ].join('\n')
    const item = addInspirationItem({ title: '装修笔记', content, kind: 'video', format: 'md', folderId: null })!
    render(<InspirationLibraryPanel onOpenSources={() => {}} />)
    await userEvent.click(screen.getByTestId(`inspiration-item-${item.id}`))
    await userEvent.click(screen.getByRole('button', { name: '阅读' }))

    const preview = screen.getByTestId('inspiration-content-preview')
    expect(preview).not.toHaveTextContent('source_id')
    expect(preview).not.toHaveTextContent('claim_id')
    expect(within(preview).getByRole('heading', { name: '装修笔记' })).toBeInTheDocument()
    expect(within(preview).getByRole('table')).toBeInTheDocument()
    expect(within(preview).getByRole('columnheader', { name: '视频怎么看' })).toBeInTheDocument()
    expect(within(preview).getByRole('cell', { name: '先看有没有漏项' })).toBeInTheDocument()
    expect(within(preview).getByAltText('接缝特写（01:23）')).toHaveAttribute('src', 'data:image/jpeg;base64,/9j/4AAQ')
  })

  it('阅读视图把 ::screenshot 块渲染成带批注的原图,图已内联所以不取图', async () => {
    const fetchMock = vi.fn(() => new Promise<Response>(() => {}))
    vi.stubGlobal('fetch', fetchMock)
    const dataUrl = 'data:image/jpeg;base64,/9j/4AAQ'
    const content = [
      '# 基金复盘', '',
      `::screenshot{src="${dataUrl}" alt="图3" viewport="1080x1440"}`,
      ':::annotation{x=6.5 y=20.5 w=72.2 h=5.3 mark="underline" color="red"}',
      '投入 18 万 → 24.6 万，浮盈约 37%',
      ':::',
      '::', '',
      '收尾一句',
    ].join('\n')
    const item = addInspirationItem({ title: '基金复盘', content, kind: 'video', format: 'md', folderId: null })!
    render(<InspirationLibraryPanel onOpenSources={() => {}} />)
    await userEvent.click(screen.getByTestId(`inspiration-item-${item.id}`))
    await userEvent.click(screen.getByRole('button', { name: '阅读' }))

    const preview = screen.getByTestId('inspiration-content-preview')
    await waitFor(() => expect(preview.querySelector('.vk-annotated .ca-mark')).toBeInTheDocument())
    expect(within(preview).getByAltText('图3')).toHaveAttribute('src', dataUrl)
    expect(preview.querySelector('.ca-notes li')).toHaveTextContent('投入 18 万 → 24.6 万，浮盈约 37%')
    expect(preview).toHaveTextContent('收尾一句')
    expect(preview).not.toHaveTextContent('::screenshot')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('粘贴公众号文章链接后抓取正文并以阅读模式打开', async () => {
    const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }))
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('http://127.0.0.1:5000/inspiration/wechat-article?')) return reply({ finalUrl: 'https://mp.weixin.qq.com/s/abc', html: WECHAT_ARTICLE_PAGE })
      if (url.startsWith('http://127.0.0.1:5000/article-image?')) return Promise.resolve(new Response(new Blob(['png']), { headers: { 'content-type': 'image/png' } }))
      return reply({ error: url }, 404)
    })
    vi.stubGlobal('fetch', fetchMock)
    try {
      render(<InspirationLibraryPanel baseUrl="http://127.0.0.1:5000" onOpenSources={() => {}} />)

      await userEvent.click(screen.getByRole('button', { name: '添加公众号文章' }))
      await userEvent.type(screen.getByRole('textbox', { name: '公众号文章链接' }), 'https://mp.weixin.qq.com/s/abc')
      await userEvent.click(screen.getByRole('button', { name: '添加' }))

      expect(await screen.findByTestId('inspiration-content-preview')).toHaveTextContent('正文内容')
      expect(screen.queryByRole('dialog', { name: '添加公众号文章' })).not.toBeInTheDocument()
      expect(screen.getByTestId('inspiration-title-input')).toHaveValue('苹果子公司因违反对俄制裁受到英国处罚')
      expect(screen.getByText('公众号文章')).toBeInTheDocument()
      expect((await screen.findByRole('img', { name: '配图' })).getAttribute('src')).toMatch(/^data:image\/png;base64,/)
      expect(screen.getByTestId('inspiration-library-toast')).toHaveTextContent('已存入灵感库')
      expect(loadInspirationLibrary().items[0]).toMatchObject({ kind: 'article', source: 'https://mp.weixin.qq.com/s/abc' })

      await userEvent.click(screen.getByRole('button', { name: /返回目录/ }))
      await userEvent.click(screen.getByRole('button', { name: '添加公众号文章' }))
      await userEvent.type(screen.getByRole('textbox', { name: '公众号文章链接' }), 'https://mp.weixin.qq.com/s/abc')
      await userEvent.click(screen.getByRole('button', { name: '添加' }))
      expect(await screen.findByText('这篇文章已在灵感库中')).toBeInTheDocument()
      expect(loadInspirationLibrary().items).toHaveLength(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('阅读视图重新渲染时不会重复加载公众号图片', async () => {
    const item = addInspirationItem({
      title: '图文文章',
      content: '![图一](https://mmbiz.qpic.cn/a/640?wx_fmt=png)\n\n![图二](https://mmbiz.qpic.cn/b/640?wx_fmt=png)',
      kind: 'article',
      format: 'md',
      folderId: null,
    })!
    const fetchMock = vi.fn(() => Promise.resolve(new Response(new Blob(['png']), { headers: { 'content-type': 'image/png' } })))
    vi.stubGlobal('fetch', fetchMock)
    try {
      render(<InspirationLibraryPanel baseUrl="http://127.0.0.1:5000" onOpenSources={() => {}} />)
      await userEvent.click(screen.getByTestId(`inspiration-item-${item.id}`))
      await userEvent.click(screen.getByRole('button', { name: '阅读' }))
      const image = await screen.findByRole('img', { name: '图一' })
      await screen.findByRole('img', { name: '图二' })
      expect(fetchMock).toHaveBeenCalledTimes(2)

      await userEvent.type(screen.getByTestId('inspiration-title-input'), '（改）')

      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(screen.getByRole('img', { name: '图一' })).toBe(image)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('微信要求验证时在对话框内提示原因', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({ error: '微信要求验证，暂时抓不到文章', reasonCode: 'verification-required' }), { status: 429, headers: { 'content-type': 'application/json' } }))))
    try {
      render(<InspirationLibraryPanel onOpenSources={() => {}} />)

      await userEvent.click(screen.getByRole('button', { name: '添加公众号文章' }))
      await userEvent.type(screen.getByRole('textbox', { name: '公众号文章链接' }), 'https://mp.weixin.qq.com/s/abc')
      await userEvent.click(screen.getByRole('button', { name: '添加' }))

      expect(await screen.findByRole('alert')).toHaveTextContent('微信要求验证，暂时抓不到，请稍后再试')
      expect(screen.getByRole('dialog', { name: '添加公众号文章' })).toBeInTheDocument()
      expect(loadInspirationLibrary().items).toHaveLength(0)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
