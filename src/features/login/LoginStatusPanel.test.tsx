import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LoginStatusPanel } from './LoginStatusPanel'
import { useAppStore } from '../../store/appStore'
import { emptyPreferences, isAcknowledged } from '../../data/preferences'
import type { CommandManifest } from '../../data/types'
import type { PolicyDecision } from '../../data/policy'

const command = (site: string, name: string, access: 'read' | 'write' = 'read'): CommandManifest => ({
  command: `${site}/${name}`, site, name, description: '', access, browser: true, args: [],
})

const ackRequired = (site: string): PolicyDecision => ({
  commandKey: `${site}/whoami`, state: 'acknowledgement-required', decisionSource: 'tier-evaluation',
  fingerprint: `fp-${site}`,
  metadata: {
    executionPath: 'browser-bridge', authorities: ['browser-profile'], exposure: 'personal',
    effects: [], credentialFlow: 'consume', residues: [],
  },
})

const unknownDecision = (site: string): PolicyDecision => ({
  commandKey: `${site}/whoami`, state: 'unknown', decisionSource: 'unclassified', reasonCode: 'no-tier',
})

function setup(over: Partial<Parameters<typeof useAppStore.setState>[0]> = {}) {
  useAppStore.setState({
    commands: [
      command('xiaohongshu', 'whoami'), command('xiaohongshu', 'login', 'write'),
      command('xiaohongshu', 'switch-account', 'write'),
      command('bilibili', 'whoami'), command('bilibili', 'login', 'write'),
      command('chatgpt', 'whoami'),
    ],
    decisions: new Map([
      ['xiaohongshu/whoami', ackRequired('xiaohongshu')],
      ['bilibili/whoami', ackRequired('bilibili')],
      ['chatgpt/whoami', unknownDecision('chatgpt')],
    ]),
    preferences: emptyPreferences(),
    loginChecks: {}, loginQueue: [], loginInFlights: [],
    selected: undefined, pendingAcknowledgement: undefined, activeModule: 'login',
    ...over,
  })
}

async function clickRefresh(site: string) {
  await userEvent.click(screen.getByTestId(`login-refresh-${site}`))
}

beforeEach(() => { localStorage.clear(); setup() })

test('只渲染一张五列表格，不再出现登录状态分组', () => {
  render(<LoginStatusPanel />)
  expect(screen.getAllByRole('columnheader').map((header) => header.textContent)).toEqual([
    '站点', '账号', '上次检查', '状态', '操作',
  ])
  expect(screen.getAllByRole('row')).toHaveLength(4)
  expect(screen.queryByTestId('login-group-action')).not.toBeInTheDocument()
  expect(screen.queryByTestId('login-group-logged-in')).not.toBeInTheDocument()
  expect(screen.queryByTestId('login-group-other')).not.toBeInTheDocument()
})

test('通用登录信息不显示微信公众号与视频号登录行', () => {
  setup({
    commands: [
      command('weixin', 'whoami'),
      command('wechat-channels', 'whoami'),
      command('xiaohongshu', 'whoami'),
    ],
    decisions: new Map([
      ['weixin/whoami', unknownDecision('weixin')],
      ['wechat-channels/whoami', unknownDecision('wechat-channels')],
      ['xiaohongshu/whoami', unknownDecision('xiaohongshu')],
    ]),
  })
  render(<LoginStatusPanel />)

  expect(screen.queryByTestId('login-row-weixin')).not.toBeInTheDocument()
  expect(screen.queryByTestId('login-row-wechat-channels')).not.toBeInTheDocument()
  expect(screen.getByTestId('login-row-xiaohongshu')).toBeInTheDocument()
})

test('站点名前使用原版彩色 logo', () => {
  render(<LoginStatusPanel />)
  expect(screen.getByTestId('login-logo-xiaohongshu')).toHaveAttribute('src', '/site-logos/xiaohongshu.svg')
  expect(screen.getByTestId('login-logo-bilibili')).toHaveAttribute('src', '/site-logos/bilibili.svg')
  expect(screen.getByTestId('login-row-xiaohongshu')).toHaveTextContent('小红书')
  expect(screen.getByTestId('login-row-bilibili')).toHaveTextContent('B站')
})

test('徽章直接显示中文状态，并按状态分色', () => {
  useAppStore.getState().acknowledgeCommand('xiaohongshu/whoami', 'fp-xiaohongshu', 1)
  useAppStore.getState().acknowledgeCommand('bilibili/whoami', 'fp-bilibili', 1)
  setup({
    preferences: useAppStore.getState().preferences,
    loginChecks: {
      xiaohongshu: { site: 'xiaohongshu', state: 'logged-in', checkedAt: Date.now() - 2 * 60 * 60_000, detail: 'LauSeusing' },
      bilibili: { site: 'bilibili', state: 'checking' },
    },
  })
  render(<LoginStatusPanel />)
  expect(screen.getByTestId('login-state-xiaohongshu')).toHaveTextContent('已登录')
  expect(screen.getByTestId('login-state-xiaohongshu')).toHaveClass('login-status-badge-success')
  expect(screen.getByTestId('login-row-xiaohongshu')).toHaveTextContent('LauSeusing')
  expect(screen.getByTestId('login-row-xiaohongshu')).toHaveTextContent('2 小时前')
  expect(screen.getByTestId('login-state-bilibili')).toHaveTextContent('检查中')
  expect(screen.getByTestId('login-state-bilibili')).toHaveClass('login-status-badge-loading')
  expect(screen.getByTestId('login-state-chatgpt')).toHaveTextContent('未审定')
  expect(screen.getByTestId('login-state-chatgpt')).toHaveClass('login-status-badge-neutral')
})

test('需重新登录与检查失败用失败色，未检查与需先确认用中性色', () => {
  useAppStore.getState().acknowledgeCommand('xiaohongshu/whoami', 'fp-xiaohongshu', 1)
  useAppStore.getState().acknowledgeCommand('bilibili/whoami', 'fp-bilibili', 1)
  setup({
    preferences: useAppStore.getState().preferences,
    loginChecks: {
      xiaohongshu: { site: 'xiaohongshu', state: 'logged-out', checkedAt: Date.now() },
    },
  })
  render(<LoginStatusPanel />)
  expect(screen.getByTestId('login-state-xiaohongshu')).toHaveTextContent('需重新登录')
  expect(screen.getByTestId('login-state-xiaohongshu')).toHaveClass('login-status-badge-failed')
  expect(screen.getByTestId('login-state-bilibili')).toHaveTextContent('未检查')
  expect(screen.getByTestId('login-state-bilibili')).toHaveClass('login-status-badge-neutral')

  act(() => {
    setup({
      preferences: useAppStore.getState().preferences,
      loginChecks: { bilibili: { site: 'bilibili', state: 'error', checkedAt: Date.now(), detail: '执行超时：网络较慢或页面卡住，稍后重试' } },
    })
  })
  expect(screen.getByTestId('login-state-bilibili')).toHaveTextContent('检查失败')
  expect(screen.getByTestId('login-state-bilibili')).toHaveClass('login-status-badge-failed')
  // 失败原因挂在徽章上,悬停可见
  expect(screen.getByTestId('login-state-bilibili')).toHaveAttribute('title', '执行超时：网络较慢或页面卡住，稍后重试')
  expect(screen.getByTestId('login-state-xiaohongshu')).not.toHaveAttribute('title')
})

test('刷新状态直接执行，只有独立箭头打开账号菜单', async () => {
  render(<LoginStatusPanel />)
  const refresh = screen.getByTestId('login-refresh-xiaohongshu')
  const trigger = screen.getByTestId('login-operation-xiaohongshu')
  expect(refresh).toHaveTextContent('刷新状态')
  expect(refresh).not.toHaveAttribute('aria-haspopup')
  expect(trigger).toHaveAccessibleName('更多账号操作')
  expect(trigger).toHaveAttribute('aria-haspopup', 'menu')
  await userEvent.click(trigger)
  const menu = screen.getByRole('menu', { name: '小红书账号操作' })
  expect(menu).toHaveClass('glass-menu-effect')
  expect(menu.parentElement).toBe(document.body)
  expect(within(menu).getAllByRole('menuitem')).toHaveLength(2)
  expect(within(menu).queryByText('刷新状态')).not.toBeInTheDocument()
  expect(within(menu).getByText('退出当前账号')).toBeInTheDocument()
  expect(within(menu).getByText('切换账号')).toBeInTheDocument()
})

test('未审定站点保留在表格中，刷新状态不可执行', async () => {
  render(<LoginStatusPanel />)
  expect(screen.getByTestId('login-state-chatgpt')).toHaveTextContent('未审定')
  expect(screen.getByTestId('login-refresh-chatgpt')).toBeDisabled()
})

test('待确认站点选择刷新状态会打开原有确认流程', async () => {
  render(<LoginStatusPanel />)
  expect(screen.getByTestId('login-state-xiaohongshu')).toHaveTextContent('需先确认')
  await clickRefresh('xiaohongshu')
  expect(useAppStore.getState().pendingAcknowledgement?.command.command).toBe('xiaohongshu/whoami')
  expect(useAppStore.getState().loginQueue).toEqual([])
})

test('已确认站点选择刷新状态只把该站入队', async () => {
  useAppStore.getState().acknowledgeCommand('xiaohongshu/whoami', 'fp-xiaohongshu', 1)
  render(<LoginStatusPanel />)
  await clickRefresh('xiaohongshu')
  expect(useAppStore.getState().loginQueue).toEqual(['xiaohongshu'])
})

test('切换账号进入该站点的 switch-account 命令详情；无 logout 命令时退出项置灰', async () => {
  render(<LoginStatusPanel />)
  await userEvent.click(screen.getByTestId('login-operation-xiaohongshu'))
  const menu = screen.getByRole('menu', { name: '小红书账号操作' })
  expect(within(menu).getByRole('menuitem', { name: '退出当前账号' })).toBeDisabled()
  await userEvent.click(within(menu).getByRole('menuitem', { name: '切换账号' }))
  expect(useAppStore.getState().selected?.command).toBe('xiaohongshu/switch-account')
  expect(useAppStore.getState().activeModule).toBe('commands')
})

test('站点没有切换账号命令时切换项置灰，不拿 login 顶替', async () => {
  render(<LoginStatusPanel />)
  await userEvent.click(screen.getByTestId('login-operation-bilibili'))
  const menu = screen.getByRole('menu', { name: 'B站账号操作' })
  expect(within(menu).getByRole('menuitem', { name: '切换账号' })).toBeDisabled()
})

test('菜单支持方向键与 Escape，并将焦点归还触发器', async () => {
  render(<LoginStatusPanel />)
  const trigger = screen.getByTestId('login-operation-xiaohongshu')
  trigger.focus()
  await userEvent.keyboard('{ArrowDown}')
  await waitFor(() => expect(screen.getByRole('menuitem', { name: '切换账号' })).toHaveFocus())
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  expect(trigger).toHaveFocus()
})

test('检查全部登录状态只排可检查的站点', async () => {
  useAppStore.getState().acknowledgeCommand('xiaohongshu/whoami', 'fp-xiaohongshu', 1)
  useAppStore.getState().acknowledgeCommand('bilibili/whoami', 'fp-bilibili', 1)
  render(<LoginStatusPanel />)
  expect(screen.getByTestId('refresh-all-logins')).toHaveAttribute('title', '刷新全部站点登录状态')
  await userEvent.click(screen.getByTestId('refresh-all-logins'))
  expect(useAppStore.getState().loginQueue.sort()).toEqual(['bilibili', 'xiaohongshu'])
})

test('工具栏不再显示分类摘要和队列提示文字', () => {
  render(<LoginStatusPanel />)
  expect(screen.queryByTestId('login-summary')).not.toBeInTheDocument()
  expect(screen.queryByTestId('login-queue-status')).not.toBeInTheDocument()
  expect(screen.queryByText('无待处理检查')).not.toBeInTheDocument()
})

test('判决在检查后收紧时以判决为准', () => {
  setup({ loginChecks: { chatgpt: { site: 'chatgpt', state: 'logged-in', checkedAt: 1, detail: '某账号' } } })
  render(<LoginStatusPanel />)
  expect(screen.getByTestId('login-state-chatgpt')).toHaveTextContent('未审定')
  expect(screen.getByTestId('login-row-chatgpt')).not.toHaveTextContent('某账号')
})

test('定时检查默认关闭，开启后不显示额外提示', async () => {
  render(<LoginStatusPanel />)
  const toggle = screen.getByTestId('auto-refresh-toggle')
  const interval = screen.getByTestId('auto-refresh-minutes')
  expect(toggle).not.toBeChecked()
  expect(interval).toBeDisabled()
  await userEvent.click(toggle)
  expect(toggle).toBeChecked()
  expect(interval).toBeEnabled()
  expect(screen.queryByTestId('auto-refresh-note')).not.toBeInTheDocument()
})

test('自动刷新配置只写入布局存储', async () => {
  render(<LoginStatusPanel />)
  await userEvent.click(screen.getByTestId('auto-refresh-toggle'))
  expect(JSON.parse(localStorage.getItem('opencli-app:layout:v1')!).autoLoginRefresh).toBe(true)
  expect(localStorage.getItem('opencli-app:prefs:v2') ?? '').not.toContain('autoLoginRefresh')
})

test('单站排队不禁用其他站点的刷新操作', async () => {
  useAppStore.getState().acknowledgeCommand('xiaohongshu/whoami', 'fp-xiaohongshu', 1)
  useAppStore.getState().acknowledgeCommand('bilibili/whoami', 'fp-bilibili', 1)
  setup({ preferences: useAppStore.getState().preferences })
  render(<LoginStatusPanel />)

  await clickRefresh('xiaohongshu')
  expect(screen.getByTestId('login-refresh-bilibili')).toBeEnabled()
  await clickRefresh('bilibili')
  expect(useAppStore.getState().loginQueue.sort()).toEqual(['bilibili', 'xiaohongshu'])
})

test('排队中与检查中分别显示各自状态，都用加载中样式', () => {
  useAppStore.getState().acknowledgeCommand('xiaohongshu/whoami', 'fp-xiaohongshu', 1)
  useAppStore.getState().acknowledgeCommand('bilibili/whoami', 'fp-bilibili', 1)
  setup({
    preferences: useAppStore.getState().preferences,
    loginQueue: ['bilibili'],
    loginInFlights: [{ site: 'xiaohongshu', runId: 'login-check:xiaohongshu:n1' }],
    loginChecks: {
      xiaohongshu: { site: 'xiaohongshu', state: 'checking' },
      bilibili: { site: 'bilibili', state: 'queued' },
    },
  })
  render(<LoginStatusPanel />)
  expect(screen.getByTestId('login-state-xiaohongshu')).toHaveTextContent('检查中')
  expect(screen.getByTestId('login-state-xiaohongshu')).toHaveClass('login-status-badge-loading')
  expect(screen.getByTestId('login-state-bilibili')).toHaveTextContent('排队中')
  expect(screen.getByTestId('login-state-bilibili')).toHaveClass('login-status-badge-loading')
})

test('检查全部在已有任务排队时仍可继续补入队列', () => {
  useAppStore.getState().acknowledgeCommand('xiaohongshu/whoami', 'fp-xiaohongshu', 1)
  setup({ loginQueue: ['xiaohongshu'], preferences: useAppStore.getState().preferences })
  render(<LoginStatusPanel />)
  expect(screen.getByTestId('refresh-all-logins')).toBeEnabled()
  expect(screen.getByTestId('refresh-all-logins')).toHaveTextContent('排队 1')
})

// ── 一次确认全部站点 ──────────────────────────────────────────────────

test('存在待确认站点时工具栏出现「确认并检查全部」,没有待确认时不出现', () => {
  const { unmount } = render(<LoginStatusPanel />)
  expect(screen.getByTestId('confirm-all-logins')).toHaveTextContent('确认并检查全部')
  unmount()

  useAppStore.getState().acknowledgeCommand('xiaohongshu/whoami', 'fp-xiaohongshu', 1)
  useAppStore.getState().acknowledgeCommand('bilibili/whoami', 'fp-bilibili', 1)
  setup({ preferences: useAppStore.getState().preferences })
  render(<LoginStatusPanel />)
  expect(screen.queryByTestId('confirm-all-logins')).not.toBeInTheDocument()
})

test('确认框列出待确认的站点和只读说明,未审定的站点不在其中', async () => {
  render(<LoginStatusPanel />)
  await userEvent.click(screen.getByTestId('confirm-all-logins'))

  const dialog = screen.getByTestId('confirm-all-dialog')
  expect(dialog).toHaveTextContent('将用你的 Chrome 检查以下站点的登录状态（只读）')
  const sites = within(screen.getByTestId('confirm-all-sites')).getAllByRole('listitem').map((item) => item.textContent)
  expect(sites.sort()).toEqual(['B站', '小红书'])
})

test('取消:不写入任何确认,也不入队', async () => {
  render(<LoginStatusPanel />)
  await userEvent.click(screen.getByTestId('confirm-all-logins'))
  await userEvent.click(screen.getByTestId('confirm-all-cancel'))

  expect(screen.queryByTestId('confirm-all-dialog')).not.toBeInTheDocument()
  const { preferences, loginQueue } = useAppStore.getState()
  expect(isAcknowledged(preferences, 'xiaohongshu/whoami', 'fp-xiaohongshu')).toBe(false)
  expect(isAcknowledged(preferences, 'bilibili/whoami', 'fp-bilibili')).toBe(false)
  expect(loginQueue).toEqual([])
  expect(screen.getByTestId('login-state-xiaohongshu')).toHaveTextContent('需先确认')
})

test('Esc 等同取消', async () => {
  render(<LoginStatusPanel />)
  await userEvent.click(screen.getByTestId('confirm-all-logins'))
  await userEvent.keyboard('{Escape}')

  expect(screen.queryByTestId('confirm-all-dialog')).not.toBeInTheDocument()
  expect(useAppStore.getState().loginQueue).toEqual([])
})

test('确认:各站点按各自 decision 的 fingerprint 写入确认,并全部加入检查队列', async () => {
  render(<LoginStatusPanel />)
  await userEvent.click(screen.getByTestId('confirm-all-logins'))
  await userEvent.click(screen.getByTestId('confirm-all-confirm'))

  const { preferences, loginQueue } = useAppStore.getState()
  expect(isAcknowledged(preferences, 'xiaohongshu/whoami', 'fp-xiaohongshu')).toBe(true)
  expect(isAcknowledged(preferences, 'bilibili/whoami', 'fp-bilibili')).toBe(true)
  expect(isAcknowledged(preferences, 'xiaohongshu/whoami', 'fp-bilibili')).toBe(false)   // 不串站
  expect([...loginQueue].sort()).toEqual(['bilibili', 'xiaohongshu'])
  expect(screen.queryByTestId('confirm-all-dialog')).not.toBeInTheDocument()
  // 确认后这些站点不再是「需先确认」,工具栏上的按钮也随之消失
  expect(screen.queryByTestId('confirm-all-logins')).not.toBeInTheDocument()
  expect(screen.getByTestId('login-state-xiaohongshu')).toHaveTextContent('排队中')
})

test('确认会一并检查已确认过的站点,未审定的站点始终不入队', async () => {
  useAppStore.getState().acknowledgeCommand('bilibili/whoami', 'fp-bilibili', 1)
  setup({ preferences: useAppStore.getState().preferences })
  render(<LoginStatusPanel />)
  await userEvent.click(screen.getByTestId('confirm-all-logins'))
  expect(within(screen.getByTestId('confirm-all-sites')).getAllByRole('listitem')).toHaveLength(1)   // 只列还没确认的
  await userEvent.click(screen.getByTestId('confirm-all-confirm'))

  expect([...useAppStore.getState().loginQueue].sort()).toEqual(['bilibili', 'xiaohongshu'])
})

test('单个站点的原有确认流程不变', async () => {
  render(<LoginStatusPanel />)
  await clickRefresh('xiaohongshu')

  expect(useAppStore.getState().pendingAcknowledgement?.command.command).toBe('xiaohongshu/whoami')
  expect(screen.queryByTestId('confirm-all-dialog')).not.toBeInTheDocument()
})
