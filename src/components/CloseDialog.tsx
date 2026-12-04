import { useEffect, useRef, useState } from 'react'
import { CLOSE_REQUESTED_EVENT, closeMain, onShellEvent, type CloseChoice } from '../lib/desktopShell'
import './CloseDialog.css'

/**
 * 点主窗口的关闭按钮时问去向:最小化到托盘,还是退出。勾了「记住选择」以后壳直接照办、不再问,
 * 托盘右键菜单的「关闭窗口时」可以改回来。只在桌面壳里挂载。
 */
export function CloseDialog() {
  const [open, setOpen] = useState(false)
  useEffect(() => onShellEvent(CLOSE_REQUESTED_EVENT, () => setOpen(true)), [])
  return open ? <CloseDialogCard onDone={() => setOpen(false)} /> : null
}

function CloseDialogCard({ onDone }: { onDone: () => void }) {
  const [remember, setRemember] = useState(false)
  const trayRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    trayRef.current?.focus()
    return () => previous?.focus()
  }, [])

  const choose = (action: CloseChoice) => {
    onDone()
    void closeMain(action, remember).catch((error: unknown) => console.warn('[close] close_main failed', error))
  }

  return (
    <div
      className="app-glass-dialog-backdrop ack-dialog-backdrop close-dialog-backdrop"
      onClick={onDone}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation() // 不触发 App 全局 Esc
        onDone()
      }}
    >
      <div
        data-testid="close-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="close-dialog-title"
        className="app-glass-dialog ack-dialog close-dialog"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 id="close-dialog-title" className="close-dialog__title">关闭爪爪</h3>
        <div className="close-dialog__footer">
          <label className="close-dialog__remember">
            <input
              type="checkbox"
              data-testid="close-dialog-remember"
              checked={remember}
              onChange={(event) => setRemember(event.target.checked)}
            />
            记住选择
          </label>
          <button type="button" data-testid="close-dialog-quit" className="close-dialog__quit" onClick={() => choose('quit')}>
            退出爪爪
          </button>
          <button ref={trayRef} type="button" data-testid="close-dialog-tray" className="cmd-run-btn" onClick={() => choose('tray')}>
            最小化到托盘
          </button>
        </div>
      </div>
    </div>
  )
}
