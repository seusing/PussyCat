import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createRef } from 'react'
import { OrbitList, type OrbitListHandle, type OrbitListItem } from './OrbitList'

// 缩减动效下转盘直接跳到位,停在哪一行可以当场断言。
// motion 的偏好只在首次读取时缓存,所以单独成文件并直接替身 useReducedMotion。
vi.mock('motion/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('motion/react')>()),
  useReducedMotion: () => true,
}))

const itemsOf = (...labels: string[]): OrbitListItem[] => labels.map((label, index) => ({ id: label, label, meta: `${index + 1}万+` }))
const ITEMS = itemsOf('寒潮', '露营', '滑雪', '降准')

function setup(props: Partial<Parameters<typeof OrbitList>[0]> = {}) {
  const ref = createRef<OrbitListHandle>()
  const element = (patch: typeof props = {}) => (
    <OrbitList ref={ref} label="热词" items={ITEMS} rollKey="a" rollLabel="摇一个词" autoPlay {...props} {...patch} />
  )
  const { rerender, container } = render(element())
  return {
    ref,
    container,
    update: (patch: typeof props) => rerender(element(patch)),
    wheel: screen.getByRole('slider', { name: '热词' }),
    word: () => screen.getByRole('slider').getAttribute('aria-valuetext'),
    selected: () => container.querySelector('.orbit-row[data-active]')?.textContent,
  }
}

test('停在第一个词,后面跟着它的热度;词不够时重复着填满转盘', () => {
  const { word, selected, wheel, container } = setup()
  expect(word()).toBe('寒潮')
  expect(selected()).toBe('寒潮1万+')
  expect(wheel).toHaveAttribute('aria-valuemax', '3')
  const rows = container.querySelectorAll('.orbit-row')
  expect(rows.length % ITEMS.length).toBe(0)
  expect(rows.length).toBeGreaterThan(ITEMS.length)
})

test('方向键一行一行走,首尾相接;Home 和 End 到两头', () => {
  const { wheel, word } = setup()
  const press = (...keys: string[]) => keys.map((key) => {
    fireEvent.keyDown(wheel, { key })
    return word()
  })
  expect(press('ArrowDown', 'ArrowDown', 'ArrowUp')).toEqual(['露营', '滑雪', '露营'])
  expect(press('End', 'ArrowDown', 'ArrowUp', 'Home')).toEqual(['降准', '寒潮', '降准', '寒潮'])
})

test('点一行就转到它', () => {
  const { container, word } = setup()
  fireEvent.click([...container.querySelectorAll('.orbit-row')].find((row) => row.textContent?.startsWith('滑雪'))!)
  expect(word()).toBe('滑雪')
})

test('点指针随机摇到另一个词', async () => {
  const random = vi.spyOn(Math, 'random').mockReturnValue(0.99)
  const { word } = setup()
  await userEvent.click(screen.getByRole('button', { name: '摇一个词' }))
  expect(word()).toBe('降准')
  random.mockReturnValue(0)
  await userEvent.click(screen.getByRole('button', { name: '摇一个词' }))
  expect(word()).toBe('寒潮')
  random.mockRestore()
})

test('换了一份列表回到第一个;只是同一份重新渲染就不动', () => {
  const { wheel, word, update } = setup()
  fireEvent.keyDown(wheel, { key: 'ArrowDown' })
  update({ items: itemsOf('寒潮', '露营', '滑雪', '降准') })
  expect(word()).toBe('露营')
  update({ items: itemsOf('红毯', '冰球'), rollKey: 'b' })
  expect(word()).toBe('红毯')
})

test('settle 说停在第几个;停住(still)时不理键盘,指针不能点', () => {
  const { ref, wheel, word, update } = setup()
  fireEvent.keyDown(wheel, { key: 'ArrowUp' })
  let index = -1
  act(() => { index = ref.current!.settle() })
  expect(index).toBe(3)
  update({ still: true, children: <input aria-label="关键词" /> })
  fireEvent.keyDown(wheel, { key: 'ArrowDown' })
  expect(word()).toBe('降准')
  expect(screen.getByRole('button', { name: '摇一个词' })).toBeDisabled()
  expect(screen.getByLabelText('关键词')).toBeInTheDocument()
})

test('一个词都没有:转盘是空的,有词了从第一个开始', () => {
  const { container, ref, word, update } = setup({ items: [], still: true })
  expect(container.querySelectorAll('.orbit-row')).toHaveLength(0)
  act(() => expect(ref.current!.settle()).toBe(0))
  update({ items: ITEMS, still: false, rollKey: 'b' })
  expect(word()).toBe('寒潮')
})
