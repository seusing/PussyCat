// 桌面壳(src-tauri/src/background.rs)的关闭、托盘和桌面爪爪接口。只在 Tauri 壳里调用。
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'

/** 点了主窗口的关闭按钮、又没记住去向时,壳发这个事件来问。 */
export const CLOSE_REQUESTED_EVENT = 'zhuazhua://close-requested'
/** 桌面爪爪又显示出来了。第一次显示时页面自己出场,壳不发。 */
export const PET_ENTER_EVENT = 'pet://enter'
/** 桌面爪爪被收起了:主窗口回来了。 */
export const PET_LEAVE_EVENT = 'pet://leave'

export type CloseChoice = 'tray' | 'quit'

/** 订阅壳发来的事件,返回取消订阅的函数。订阅是异步登记的,登记完成前就取消的,登记完立刻撤掉。 */
export function onShellEvent(event: string, handler: () => void): () => void {
  let active = true
  let stop: (() => void) | undefined
  listen(event, handler)
    .then((unlisten) => {
      if (active) stop = unlisten
      else unlisten()
    })
    .catch((error: unknown) => console.warn(`[shell] listen ${event} failed`, error))
  return () => {
    active = false
    stop?.()
  }
}

/** 关闭弹窗里选完:去托盘或退出;remember 为真时壳记住这个选择,以后不再问。 */
export const closeMain = (action: CloseChoice, remember: boolean) => invoke<void>('close_main', { action, remember })
/** 收起桌面爪爪,打开主窗口。 */
export const showMain = () => invoke<void>('show_main')
/** 在桌面爪爪上弹出右键菜单。 */
export const openPetMenu = () => invoke<void>('pet_menu')

/** 在不显示的窗口里打开一张 Google 趋势的嵌入图表,返回它取到的响应;一次只开一张,多的排队。 */
export const loadTrendsChart = (url: string) => invoke<{ status: number; body: string }>('load_trends_chart', { url })

/**
 * 把 Chrome 里「Google 趋势」的查询窗口切到最前面。命令刚报告被挡住时,窗口标题可能还没换成查询页,
 * 隔半秒再找,最多找 4 次。
 */
export async function raiseTrendsWindow(): Promise<boolean> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 500))
    if (await invoke<boolean>('raise_trends_window')) return true
  }
  return false
}
/** 查完了:切过去的查询窗口还在前台,就把爪爪切回来。 */
export const returnFromTrendsWindow = () => invoke<void>('return_from_trends_window')
