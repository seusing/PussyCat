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
