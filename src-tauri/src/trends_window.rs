//! 「Google 趋势」的查询窗口。Chrome 里的查询页被挡住时不取数据,而 Windows 不让后台的 Chrome 自己切到最前面;
//! 前台程序却可以把别的窗口切过去。用户点「查询」时爪爪就在前台,所以由爪爪把查询窗口切到前面,查完再切回来。

use std::sync::Mutex;

use tauri::{AppHandle, Manager, State};

use crate::MAIN_WINDOW_LABEL;

/// 这次查询切到前面的 Chrome 窗口(HWND);查完时它还在前台,才把爪爪切回来。
#[derive(Default)]
pub struct TrendsWindowState {
    raised: Mutex<Option<isize>>,
}

/// Chrome 的顶层窗口标题是「当前标签页标题 - Google Chrome」;查询页用 hl=zh-CN 打开,标题是「探索 - Google 趋势」,
/// 还没加载完时是网址。
fn is_query_window(class: &str, title: &str) -> bool {
    class == "Chrome_WidgetWin_1"
        && title.ends_with(" - Google Chrome")
        && (title.contains("Google 趋势") || title.contains("trends.google.com"))
}

/// 把查询窗口切到最前面(最小化的先还原)。找不到窗口或爪爪不在前台、切不过去时返回 false。
#[tauri::command]
pub fn raise_trends_window(state: State<TrendsWindowState>) -> bool {
    let raised = platform::raise_first(is_query_window);
    *state.raised.lock().unwrap_or_else(|e| e.into_inner()) = raised;
    raised.is_some()
}

/// 查完了:切过去的查询窗口还在前台(用户没有转去别的程序),就把爪爪切回来看结果。
#[tauri::command]
pub fn return_from_trends_window(app: AppHandle, state: State<TrendsWindowState>) {
    let raised = state.raised.lock().unwrap_or_else(|e| e.into_inner()).take();
    let Some(hwnd) = raised else { return };
    if platform::is_foreground(hwnd) {
        if let Some(main) = app.get_webview_window(MAIN_WINDOW_LABEL) {
            let _ = main.set_focus();
        }
    }
}

#[cfg(windows)]
mod platform {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetForegroundWindow, GetWindowTextW, IsIconic, IsWindowVisible,
        SetForegroundWindow, ShowWindow, SW_RESTORE,
    };

    fn text(read: impl FnOnce(&mut [u16]) -> i32) -> String {
        let mut buf = [0u16; 512];
        let len = read(&mut buf).max(0) as usize;
        String::from_utf16_lossy(&buf[..len.min(buf.len())])
    }

    struct Search {
        matches: fn(&str, &str) -> bool,
        found: Option<HWND>,
    }

    unsafe extern "system" fn visit(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let search = &mut *(lparam.0 as *mut Search);
        if !IsWindowVisible(hwnd).as_bool() {
            return BOOL(1);
        }
        let class = text(|buf| GetClassNameW(hwnd, buf));
        let title = text(|buf| GetWindowTextW(hwnd, buf));
        if (search.matches)(&class, &title) {
            search.found = Some(hwnd);
            return BOOL(0);
        }
        BOOL(1)
    }

    /// 按 Z 序从上往下找第一个符合的可见顶层窗口,切到前面。
    pub fn raise_first(matches: fn(&str, &str) -> bool) -> Option<isize> {
        let mut search = Search { matches, found: None };
        unsafe {
            // 回调里返回 0 提前结束时 EnumWindows 报错,不算失败
            let _ = EnumWindows(Some(visit), LPARAM(&mut search as *mut Search as isize));
            let hwnd = search.found?;
            if IsIconic(hwnd).as_bool() {
                let _ = ShowWindow(hwnd, SW_RESTORE);
            }
            SetForegroundWindow(hwnd).as_bool().then_some(hwnd.0 as isize)
        }
    }

    pub fn is_foreground(hwnd: isize) -> bool {
        unsafe { GetForegroundWindow().0 as isize == hwnd }
    }
}

#[cfg(not(windows))]
mod platform {
    pub fn raise_first(_matches: fn(&str, &str) -> bool) -> Option<isize> {
        None
    }

    pub fn is_foreground(_hwnd: isize) -> bool {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::is_query_window;

    #[test]
    fn matches_the_chrome_window_showing_the_query_page() {
        assert!(is_query_window("Chrome_WidgetWin_1", "探索 - Google 趋势 - Google Chrome"));
        assert!(is_query_window(
            "Chrome_WidgetWin_1",
            "trends.google.com/explore?q=%E9%9C%B2%E8%90%A5&hl=zh-CN - Google Chrome"
        ));
    }

    #[test]
    fn ignores_other_tabs_browsers_and_the_english_page() {
        assert!(!is_query_window("Chrome_WidgetWin_1", "Explore - Google Trends - Google Chrome"));
        assert!(!is_query_window("Chrome_WidgetWin_1", "新标签页 - Google Chrome"));
        assert!(!is_query_window("Chrome_WidgetWin_1", "探索 - Google 趋势 - 个人 - Microsoft​ Edge"));
        assert!(!is_query_window("Notepad", "探索 - Google 趋势 - Google Chrome"));
    }
}
