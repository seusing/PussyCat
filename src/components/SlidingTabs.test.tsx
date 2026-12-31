import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { SlidingTabs } from './SlidingTabs'

const TABS = [{ value: 'search', label: '搜索' }, { value: 'overview', label: '概览' }, { value: 'more', label: '更多' }]

function Tabs({ onChange }: { onChange: (value: string) => void }) {
  const [value, setValue] = useState('search')
  return <SlidingTabs label="页面" tabs={TABS} value={value} onChange={(next) => { onChange(next); setValue(next) }} />
}
const selected = () => screen.getAllByRole('tab').filter((tab) => tab.getAttribute('aria-selected') === 'true').map((tab) => tab.textContent)

test('点一项就选中它;点已经选中的也通知', async () => {
  const onChange = vi.fn()
  render(<Tabs onChange={onChange} />)
  expect(screen.getByRole('tablist', { name: '页面' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('tab', { name: '概览' }))
  expect(selected()).toEqual(['概览'])
  await userEvent.click(screen.getByRole('tab', { name: '概览' }))
  expect(onChange.mock.calls).toEqual([['overview'], ['overview']])
})

test('左右键换一项,到头绕回来,焦点跟着走;Tab 键只停在选中的那一项', async () => {
  render(<Tabs onChange={() => {}} />)
  await userEvent.tab()
  expect(screen.getByRole('tab', { name: '搜索' })).toHaveFocus()
  await userEvent.keyboard('{ArrowLeft}')
  expect(selected()).toEqual(['更多'])
  expect(screen.getByRole('tab', { name: '更多' })).toHaveFocus()
  await userEvent.keyboard('{ArrowRight}{ArrowRight}')
  expect(selected()).toEqual(['概览'])
  await userEvent.tab()
  expect(document.body).toHaveFocus()
})
