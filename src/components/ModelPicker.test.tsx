import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { ModelPicker, type PickerModel } from './ModelPicker'

const MODELS: PickerModel[] = [
  { id: 'deep', name: 'DeepSeek', tag: '深度分析', description: 'deepseek-v4 · 推理强度 high' },
  { id: 'kimi', name: 'Kimi', description: 'kimi-k3' },
  { id: 'glm', name: 'GLM', description: 'glm-5' },
]

function Harness({ onChange = () => {}, onOpen }: { onChange?: (id: string) => void; onOpen?: () => void }) {
  const [value, setValue] = useState<string | null>('deep')
  return (
    <ModelPicker
      models={MODELS}
      value={value}
      onChange={(id) => {
        setValue(id)
        onChange(id)
      }}
      onOpen={onOpen}
      label="模型"
      placeholder="选模型"
    />
  )
}

const trigger = () => screen.getByRole('button', { name: /^模型：/ })

describe('ModelPicker', () => {
  it('展开后搜索框拿到焦点，输入能筛选，底部是当前行的说明', async () => {
    const onOpen = vi.fn()
    render(<Harness onOpen={onOpen} />)
    expect(trigger()).toHaveAccessibleName('模型：DeepSeek')

    await userEvent.click(trigger())
    expect(onOpen).toHaveBeenCalledTimes(1)
    const search = screen.getByRole('combobox', { name: '搜索模型' })
    expect(search).toHaveFocus()
    expect(screen.getAllByRole('option')).toHaveLength(3)
    expect(screen.getByRole('option', { name: /DeepSeek/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('deepseek-v4 · 推理强度 high')).toBeInTheDocument()

    await userEvent.type(search, 'ki')
    expect(screen.getAllByRole('option').map((row) => row.textContent)).toEqual(['Kimi'])
    await userEvent.clear(search)
    await userEvent.type(search, 'zzz')
    expect(screen.queryAllByRole('option')).toHaveLength(0)
    expect(screen.getByText('没有匹配的模型')).toBeInTheDocument()
  })

  it('方向键加 Enter 选中，收起后药丸换成新名字，焦点回到药丸', async () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    await userEvent.click(trigger())
    const search = screen.getByRole('combobox', { name: '搜索模型' })
    fireEvent.keyDown(search, { key: 'ArrowDown' })
    fireEvent.keyDown(search, { key: 'ArrowDown' })
    expect(search).toHaveAttribute('aria-activedescendant', screen.getByRole('option', { name: 'GLM' }).id)
    fireEvent.keyDown(search, { key: 'Enter' })

    expect(onChange).toHaveBeenCalledWith('glm')
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument())
    expect(trigger()).toHaveAccessibleName('模型：GLM')
    expect(trigger()).toHaveFocus()
    expect(trigger()).toHaveAttribute('aria-expanded', 'false')
  })

  it('点已选中的那一行只收起，不调 onChange', async () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    await userEvent.click(trigger())
    await userEvent.click(screen.getByRole('option', { name: /DeepSeek/ }))
    expect(onChange).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument())
  })

  it('Esc 收起并把焦点还给药丸；点面板外面也会收起', async () => {
    render(<Harness />)
    await userEvent.click(trigger())
    fireEvent.keyDown(screen.getByRole('combobox', { name: '搜索模型' }), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument())
    expect(trigger()).toHaveFocus()

    await userEvent.click(trigger())
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    fireEvent.pointerDown(document.body)
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument())
  })

  it('药丸上按方向键也能展开', async () => {
    render(<Harness />)
    fireEvent.keyDown(trigger(), { key: 'ArrowDown' })
    expect(screen.getByRole('listbox', { name: '模型' })).toBeInTheDocument()
  })

  it('选中的 id 不在列表里时显示占位文字', () => {
    render(<ModelPicker models={MODELS} value={null} onChange={() => {}} label="模型" placeholder="选模型" />)
    expect(trigger()).toHaveAccessibleName('模型：选模型')
  })
})
