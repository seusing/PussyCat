import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { ModelPicker, type MenuOption, type Submenu } from './ModelPicker'

const MODELS: MenuOption[] = [
  { id: 'sol', label: 'GPT-6.2 Sol', tag: '深度分析' },
  { id: 'astra', label: 'GPT-6.2 Astra' },
  { id: 'terra', label: 'GPT-6.1 Terra' },
]
const MORE: MenuOption[] = [
  ...MODELS,
  { id: 'gpt-5.6-luna', label: 'Luna', title: 'gpt-5.6-luna' },
  { id: 'mini', label: 'GPT-5.4 Mini' },
]

function Harness({ onChange = () => {}, onEffort = () => {}, onMore = () => {}, onOpen, note }: {
  onChange?: (id: string) => void
  onEffort?: (id: string) => void
  onMore?: (id: string) => void
  onOpen?: () => void
  note?: string
}) {
  const [value, setValue] = useState('sol')
  const [effort, setEffort] = useState('medium')
  const effortSub: Submenu = {
    key: 'effort',
    label: '推理强度',
    value: effort,
    options: ['low', 'medium', 'high', 'max'].map((id) => ({ id, label: id, ...(id === 'max' ? { warning: '回答可能要等十几分钟' } : {}) })),
    selected: effort,
    onSelect: (id) => {
      setEffort(id)
      onEffort(id)
    },
  }
  const moreSub: Submenu = {
    key: 'more',
    label: '更多模型',
    options: MORE,
    selected: value,
    onSelect: (id) => {
      setValue(id)
      onMore(id)
    },
    searchable: true,
    note,
  }
  return (
    <ModelPicker
      models={MODELS}
      value={value}
      onChange={(id) => {
        setValue(id)
        onChange(id)
      }}
      sections={[[effortSub], [moreSub]]}
      name={MORE.find((model) => model.id === value)?.label ?? value}
      detail={effort}
      label="模型"
      onOpen={onOpen}
    />
  )
}

const trigger = () => screen.getByRole('button', { name: /^模型：/ })
const menu = () => screen.getByRole('menu', { name: '模型' })
const closed = () => waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())

describe('ModelPicker', () => {
  it('第一层是模型：当前的打勾，其余标数字；下面是带当前值的子菜单行', async () => {
    const onOpen = vi.fn()
    render(<Harness onOpen={onOpen} />)
    expect(trigger()).toHaveAccessibleName('模型：GPT-6.2 Sol')
    expect(trigger()).toHaveTextContent('medium')

    await userEvent.click(trigger())
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(menu()).toHaveFocus()
    const rows = within(menu()).getAllByRole('menuitemradio')
    expect(rows.map((row) => row.textContent)).toEqual(['GPT-6.2 Sol深度分析', 'GPT-6.2 Astra2', 'GPT-6.1 Terra3'])
    expect(rows[0]).toHaveAttribute('aria-checked', 'true')
    expect(within(menu()).getAllByRole('separator')).toHaveLength(2)
    expect(within(menu()).getAllByRole('menuitem').map((row) => row.textContent)).toEqual(['推理强度medium', '更多模型'])
  })

  it('按数字键直接选第几个模型，收起后焦点回到药丸', async () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    await userEvent.click(trigger())
    fireEvent.keyDown(menu(), { key: '3' })

    expect(onChange).toHaveBeenCalledWith('terra')
    await closed()
    expect(trigger()).toHaveAccessibleName('模型：GPT-6.1 Terra')
    expect(trigger()).toHaveFocus()
  })

  it('方向键走到子菜单行，→ 展开，Enter 选中后整个菜单收起', async () => {
    const onEffort = vi.fn()
    render(<Harness onEffort={onEffort} />)
    await userEvent.click(trigger())
    fireEvent.keyDown(menu(), { key: 'End' })
    fireEvent.keyDown(menu(), { key: 'ArrowUp' })
    expect(menu()).toHaveAttribute('aria-activedescendant', screen.getByRole('menuitem', { name: /推理强度/ }).id)

    fireEvent.keyDown(menu(), { key: 'ArrowRight' })
    const efforts = screen.getByRole('listbox', { name: '推理强度' })
    expect(screen.getByRole('menuitem', { name: /推理强度/ })).toHaveAttribute('aria-expanded', 'true')
    await waitFor(() => expect(efforts).toHaveFocus())
    expect(screen.getByRole('option', { name: 'medium' })).toHaveAttribute('aria-selected', 'true')
    expect(within(screen.getByRole('option', { name: 'max' })).getByTitle('回答可能要等十几分钟')).toBeInTheDocument()

    fireEvent.keyDown(efforts, { key: 'ArrowDown' })
    fireEvent.keyDown(efforts, { key: 'Enter' })
    expect(onEffort).toHaveBeenCalledWith('high')
    await closed()
    expect(trigger()).toHaveTextContent('high')
    expect(trigger()).toHaveFocus()
  })

  it('子菜单里 Esc 回到第一层，再按 Esc 收起', async () => {
    render(<Harness />)
    await userEvent.click(trigger())
    fireEvent.keyDown(menu(), { key: 'End' })
    fireEvent.keyDown(menu(), { key: 'Enter' })
    const search = screen.getByRole('combobox', { name: '搜索模型' })
    await waitFor(() => expect(search).toHaveFocus())

    fireEvent.keyDown(search, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument())
    expect(menu()).toHaveFocus()
    expect(menu()).toHaveAttribute('aria-activedescendant', screen.getByRole('menuitem', { name: /更多模型/ }).id)
    fireEvent.keyDown(menu(), { key: 'Escape' })
    await closed()
    expect(trigger()).toHaveFocus()
  })

  it('更多模型能搜，按名字或模型 id 都行；选中的换到药丸上', async () => {
    const onMore = vi.fn()
    render(<Harness onMore={onMore} note="模型列表没取到：API key 无效或已过期" />)
    await userEvent.click(trigger())
    await userEvent.click(screen.getByRole('menuitem', { name: /更多模型/ }))
    const list = screen.getByRole('listbox', { name: '更多模型' })
    expect(within(list).getAllByRole('option')).toHaveLength(5)
    expect(screen.getByText('模型列表没取到：API key 无效或已过期')).toBeInTheDocument()

    const search = screen.getByRole('combobox', { name: '搜索模型' })
    await userEvent.type(search, '5.6')
    expect(within(list).getAllByRole('option').map((row) => row.textContent)).toEqual(['Luna'])
    await userEvent.clear(search)
    await userEvent.type(search, 'zzz')
    expect(within(list).queryAllByRole('option')).toHaveLength(0)
    expect(screen.getByText('没有匹配的模型')).toBeInTheDocument()

    await userEvent.clear(search)
    await userEvent.type(search, 'mini')
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onMore).toHaveBeenCalledWith('mini')
    await closed()
    expect(trigger()).toHaveAccessibleName('模型：GPT-5.4 Mini')
  })

  it('指针停在子菜单行上就展开；已开着一个时，换到别的行要停一会儿', async () => {
    vi.useFakeTimers()
    try {
      render(<Harness />)
      fireEvent.click(trigger())
      fireEvent.pointerMove(screen.getByRole('menuitem', { name: /推理强度/ }))
      expect(screen.getByRole('listbox', { name: '推理强度' })).toBeInTheDocument()

      fireEvent.pointerMove(screen.getByRole('menuitem', { name: /更多模型/ }))
      expect(screen.getByRole('menuitem', { name: /推理强度/ })).toHaveAttribute('aria-expanded', 'true')
      act(() => { vi.advanceTimersByTime(150) })
      expect(screen.getByRole('menuitem', { name: /更多模型/ })).toHaveAttribute('aria-expanded', 'true')

      // 从行上移进子菜单途中扫过模型行,进了子菜单就不收
      fireEvent.pointerMove(screen.getAllByRole('menuitemradio')[0])
      fireEvent.pointerEnter(screen.getByRole('listbox', { name: '更多模型' }).closest('.model-picker-flyout')!)
      act(() => { vi.advanceTimersByTime(150) })
      expect(screen.getByRole('menuitem', { name: /更多模型/ })).toHaveAttribute('aria-expanded', 'true')
    } finally {
      vi.useRealTimers()
    }
  })

  it('点面板外面收起，点在子菜单里不算外面；药丸上按方向键也能展开', async () => {
    render(<Harness />)
    await userEvent.click(trigger())
    await userEvent.click(screen.getByRole('menuitem', { name: /推理强度/ }))
    fireEvent.pointerDown(screen.getByRole('listbox', { name: '推理强度' }))
    expect(menu()).toBeInTheDocument()
    fireEvent.pointerDown(document.body)
    await closed()

    fireEvent.keyDown(trigger(), { key: 'ArrowDown' })
    expect(menu()).toBeInTheDocument()
  })
})
