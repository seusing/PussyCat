import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { StartupSplash } from './components/StartupSplash'
import { CloseDialog } from './components/CloseDialog'
import { createHostSelection } from './host'
import { connectInspirationLibrary } from './features/inspiration/inspirationLibrary'
import { createHostInspirationPersistence } from './features/inspiration/inspirationHostClient'
import { installExternalLinkHandler, isDesktopShell } from './lib/externalLinks'
import { connectAgentHistory } from './features/agent/agentStore'
import { createHostAgentHistoryPersistence } from './features/agent/agentHistory'
import { useCharts } from './features/trends/chartsStore'
import { chartSource } from './features/trends/trendsCharts'
import { useTrends } from './features/trends/trendsStore'
import { loadTrendsChart, raiseTrendsWindow, returnFromTrendsWindow } from './lib/desktopShell'
import './index.css'

const hostSelection = createHostSelection({
  search: window.location.search,
  env: import.meta.env,
  boot: window.__OPENCLI_BOOT__,
})

// 灵感库和爪爪对话记录都以宿主上的文件为准:先于渲染接上宿主,读取完成前不写入。
// 演示模式没有宿主,只在内存里。
if (hostSelection.mode === 'connected') {
  connectInspirationLibrary(createHostInspirationPersistence(hostSelection.baseUrl))
  connectAgentHistory(createHostAgentHistoryPersistence(hostSelection.baseUrl), hostSelection.baseUrl)
}

// 外站链接一律交给系统浏览器(桌面壳里 target="_blank" 点了没反应)
installExternalLinkHandler()

// 「Google 趋势」:图表由桌面壳在不显示的窗口里打开;取不到、改用 Chrome 查时,
// 查询窗口被挡住就由桌面壳把它切到前面,查完切回爪爪
if (isDesktopShell()) {
  if (hostSelection.mode === 'connected') useCharts.getState().bindSource(chartSource(loadTrendsChart))
  useTrends.getState().bindQueryWindow({ raise: raiseTrendsWindow, restore: returnFromTrendsWindow })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <StartupSplash>
      <App
        host={hostSelection.host}
        catalogSource={hostSelection.catalogSource}
        mode={hostSelection.mode}
        baseUrl={hostSelection.baseUrl}
      />
    </StartupSplash>
    {isDesktopShell() && <CloseDialog />}
  </StrictMode>,
)
