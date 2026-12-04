//! 后台运行:关闭主窗口时的去向(询问 / 最小化到托盘 / 退出)、托盘图标和桌面爪爪。
//!
//! 去向存在应用配置目录的 `close-action.json`,由这里读写 —— 记住选择之后,即使页面卡住,
//! 点关闭也照样按选择执行。只有「询问」时才给主窗口发 `zhuazhua://close-requested`,
//! 页面弹窗选完再调回 `close_main`。

use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use tauri::{
    menu::{CheckMenuItem, IsMenuItem, Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    webview::PageLoadEvent,
    AppHandle, CloseRequestApi, Emitter, Manager, PhysicalPosition, PhysicalRect, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder, Window, Wry,
};

use crate::MAIN_WINDOW_LABEL;

pub const PET_WINDOW_LABEL: &str = "pet";
const TRAY_ID: &str = "zhuazhua";
/// 主窗口:问用户关闭后去哪儿。
const CLOSE_REQUESTED_EVENT: &str = "zhuazhua://close-requested";
/// 桌面爪爪:窗口又显示出来了,播出场动画、重新开始查任务。第一次建窗时页面自己播,不发。
const PET_ENTER_EVENT: &str = "pet://enter";
/// 桌面爪爪:窗口被收起(主窗口回来了),停止查任务、清掉提醒点。
const PET_LEAVE_EVENT: &str = "pet://leave";
const CLOSE_ACTION_FILE: &str = "close-action.json";
/// 桌面爪爪窗口的边长、离工作区右下角的距离(逻辑像素)。窗口比爪爪大一圈,给跳跃和头顶的点留地方。
const PET_SIZE: f64 = 160.0;
const PET_MARGIN: f64 = 16.0;

const MENU_SHOW: &str = "zhuazhua-show";
const MENU_QUIT: &str = "zhuazhua-quit";
const MENU_CLOSE_ASK: &str = "zhuazhua-close-ask";
const MENU_CLOSE_TRAY: &str = "zhuazhua-close-tray";
const MENU_CLOSE_QUIT: &str = "zhuazhua-close-quit";

/// 点主窗口关闭按钮之后去哪儿。
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CloseAction {
    #[default]
    Ask,
    Tray,
    Quit,
}

impl CloseAction {
    const ALL: [CloseAction; 3] = [CloseAction::Ask, CloseAction::Tray, CloseAction::Quit];

    fn menu_id(self) -> &'static str {
        match self {
            CloseAction::Ask => MENU_CLOSE_ASK,
            CloseAction::Tray => MENU_CLOSE_TRAY,
            CloseAction::Quit => MENU_CLOSE_QUIT,
        }
    }

    fn menu_label(self) -> &'static str {
        match self {
            CloseAction::Ask => "询问",
            CloseAction::Tray => "最小化到托盘",
            CloseAction::Quit => "退出",
        }
    }

    fn from_menu_id(id: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|action| action.menu_id() == id)
    }
}

#[derive(Serialize, Deserialize)]
struct CloseActionFile {
    close_action: CloseAction,
}

/// 文件内容 → 去向。文件坏了、值不认识都按「询问」:宁可多问一次,也不替用户退出。
fn parse_close_action(text: &str) -> CloseAction {
    serde_json::from_str::<CloseActionFile>(text)
        .map(|file| file.close_action)
        .unwrap_or_default()
}

fn close_action_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|dir| dir.join(CLOSE_ACTION_FILE))
}

fn load_close_action(app: &AppHandle) -> CloseAction {
    close_action_path(app)
        .and_then(|path| std::fs::read_to_string(path).ok())
        .map(|text| parse_close_action(&text))
        .unwrap_or_default()
}

fn save_close_action(app: &AppHandle, action: CloseAction) -> Result<(), String> {
    let path = close_action_path(app).ok_or("无法解析应用配置目录")?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string(&CloseActionFile {
        close_action: action,
    })
    .map_err(|e| e.to_string())?;
    std::fs::write(&path, text).map_err(|e| e.to_string())
}

/// 托盘、关闭去向和桌面爪爪共用的状态。
#[derive(Default)]
pub struct BackgroundState {
    close_action: Mutex<CloseAction>,
    /// 托盘菜单「关闭窗口时」下的三项;去向变了要同步勾选。
    close_items: Mutex<Vec<(CloseAction, CheckMenuItem<Wry>)>>,
    /// 注入桌面爪爪的 boot 脚本(与主窗口同一份),它靠这个拿到 Host 地址查任务。
    pet_boot_script: Mutex<String>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

/// 主窗口建好后调用:读回记住的去向、建托盘。启动失败只有错误页时不调,也就没有托盘。
pub fn install(app: &AppHandle, pet_boot_script: String) {
    let state = app.state::<BackgroundState>();
    *lock(&state.pet_boot_script) = pet_boot_script;
    let action = load_close_action(app);
    *lock(&state.close_action) = action;
    if let Err(e) = build_tray(app, action) {
        // 没有托盘也能用:桌面爪爪的右键菜单同样能打开和退出。
        log::error!("[background] 托盘创建失败: {e}");
    }
}

fn build_tray(app: &AppHandle, action: CloseAction) -> tauri::Result<()> {
    let items = CloseAction::ALL
        .into_iter()
        .map(|item| {
            CheckMenuItem::with_id(
                app,
                item.menu_id(),
                item.menu_label(),
                true,
                item == action,
                None::<&str>,
            )
            .map(|check| (item, check))
        })
        .collect::<tauri::Result<Vec<_>>>()?;
    let entries: Vec<&dyn IsMenuItem<Wry>> = items
        .iter()
        .map(|(_, item)| item as &dyn IsMenuItem<Wry>)
        .collect();
    let close_menu = Submenu::with_items(app, "关闭窗口时", true, &entries)?;
    let menu = Menu::with_items(
        app,
        &[
            &MenuItem::with_id(app, MENU_SHOW, "打开爪爪", true, None::<&str>)?,
            &close_menu,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, MENU_QUIT, "退出爪爪", true, None::<&str>)?,
        ],
    )?;
    let mut tray = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("爪爪")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                reveal_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    *lock(&app.state::<BackgroundState>().close_items) = items;
    Ok(())
}

/// 全局菜单事件:托盘菜单和桌面爪爪的右键菜单都走这里。
pub fn on_menu_event(app: &AppHandle, event: MenuEvent) {
    match event.id().as_ref() {
        MENU_SHOW => reveal_main(app),
        MENU_QUIT => app.exit(0),
        id => {
            if let Some(action) = CloseAction::from_menu_id(id) {
                remember_close_action(app, action);
            }
        }
    }
}

/// 换去向:存盘,并同步托盘菜单的勾选(点已勾的那项会被系统取消勾选,这里一并勾回来)。
fn remember_close_action(app: &AppHandle, action: CloseAction) {
    let state = app.state::<BackgroundState>();
    *lock(&state.close_action) = action;
    if let Err(e) = save_close_action(app, action) {
        log::error!("[background] 关闭去向保存失败: {e}");
    }
    for (item_action, item) in lock(&state.close_items).iter() {
        let _ = item.set_checked(*item_action == action);
    }
}

/// 主窗口的关闭按钮(含 Alt+F4、任务栏「关闭窗口」):按记住的去向办,没记住就问页面。
pub fn on_main_close_requested(window: &Window, api: &CloseRequestApi) {
    api.prevent_close();
    let app = window.app_handle();
    let action = *lock(&app.state::<BackgroundState>().close_action);
    match action {
        CloseAction::Ask => {
            let _ = app.emit_to(MAIN_WINDOW_LABEL, CLOSE_REQUESTED_EVENT, ());
        }
        CloseAction::Tray => hide_to_tray(app),
        CloseAction::Quit => app.exit(0),
    }
}

/// 关闭弹窗里选完:去托盘或退出;勾了「记住选择」就存下来。
#[tauri::command]
pub fn close_main(app: AppHandle, action: CloseAction, remember: bool) {
    if remember && action != CloseAction::Ask {
        remember_close_action(&app, action);
    }
    match action {
        CloseAction::Ask => {}
        CloseAction::Tray => hide_to_tray(&app),
        CloseAction::Quit => app.exit(0),
    }
}

/// 桌面爪爪被单击:收起它,打开主窗口。
#[tauri::command]
pub fn show_main(app: AppHandle) {
    reveal_main(&app);
}

/// 桌面爪爪的右键菜单。async:弹出菜单会在主线程上阻塞到菜单关闭,不能占着 IPC 回调。
#[tauri::command]
pub async fn pet_menu(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    let menu = Menu::with_items(
        &app,
        &[
            &MenuItem::with_id(&app, MENU_SHOW, "打开爪爪", true, None::<&str>)
                .map_err(|e| e.to_string())?,
            &PredefinedMenuItem::separator(&app).map_err(|e| e.to_string())?,
            &MenuItem::with_id(&app, MENU_QUIT, "退出爪爪", true, None::<&str>)
                .map_err(|e| e.to_string())?,
        ],
    )
    .map_err(|e| e.to_string())?;
    window.popup_menu(&menu).map_err(|e| e.to_string())
}

/// 收起桌面爪爪,显示主窗口并拿到焦点。托盘单击、单实例唤起和桌面爪爪单击都走这里。
pub fn reveal_main(app: &AppHandle) {
    if let Some(pet) = app.get_webview_window(PET_WINDOW_LABEL) {
        let _ = pet.hide();
        let _ = app.emit_to(PET_WINDOW_LABEL, PET_LEAVE_EVENT, ());
    }
    if let Some(main) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        let _ = main.show();
        let _ = main.unminimize();
        let _ = main.set_focus();
    }
}

/// 隐藏主窗口,桌面上换成爪爪。
fn hide_to_tray(app: &AppHandle) {
    let main = app.get_webview_window(MAIN_WINDOW_LABEL);
    // 先记下主窗口所在的屏幕:第一次出现的爪爪放在这块屏幕的右下角
    let monitor = main.as_ref().and_then(|window| window.current_monitor().ok().flatten());
    if let Some(main) = &main {
        let _ = main.hide();
    }
    if let Some(pet) = app.get_webview_window(PET_WINDOW_LABEL) {
        let _ = pet.show();
        let _ = app.emit_to(PET_WINDOW_LABEL, PET_ENTER_EVENT, ());
        return;
    }
    let position = monitor
        .or_else(|| app.primary_monitor().ok().flatten())
        .map(|monitor| pet_position(monitor.work_area(), monitor.scale_factor()));
    // Windows 上在同步命令或窗口事件回调里建 webview 会死锁(WebviewWindowBuilder::new 的
    // Known issues),而这里正是从这两处调进来的。建窗放到单独的线程:builder 把请求派回主线程,
    // 阻塞的只是这条线程。
    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(e) = build_pet_window(&app, position) {
            log::error!("[background] 桌面爪爪创建失败: {e}");
        }
    });
}

/// 桌面爪爪:透明、无边框、总在最前、不占任务栏、不抢焦点。第一次最小化时才建,
/// 之后只显示和隐藏,拖到哪儿这次运行里就一直在哪儿。页面加载完才显示,出场动画由页面挂载时自己播。
fn build_pet_window(
    app: &AppHandle,
    position: Option<PhysicalPosition<i32>>,
) -> tauri::Result<()> {
    let script = lock(&app.state::<BackgroundState>().pet_boot_script).clone();
    let pet = WebviewWindowBuilder::new(app, PET_WINDOW_LABEL, WebviewUrl::App("pet.html".into()))
        .title("爪爪")
        .inner_size(PET_SIZE, PET_SIZE)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focusable(false)
        .focused(false)
        .visible(false)
        .initialization_script(script)
        .on_page_load(|window, payload| {
            if payload.event() == PageLoadEvent::Finished {
                let _ = window.show();
            }
        })
        .build()?;
    if let Some(position) = position {
        pet.set_position(position)?;
    }
    Ok(())
}

/// 爪爪窗口左上角的物理坐标:贴着工作区(不含任务栏)右下角,留出边距。
fn pet_position(work_area: &PhysicalRect<i32, u32>, scale: f64) -> PhysicalPosition<i32> {
    let offset = ((PET_SIZE + PET_MARGIN) * scale).round() as i32;
    PhysicalPosition::new(
        work_area.position.x + work_area.size.width as i32 - offset,
        work_area.position.y + work_area.size.height as i32 - offset,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::PhysicalSize;

    #[test]
    fn close_action_round_trips_and_falls_back_to_ask() {
        for action in CloseAction::ALL {
            let text = serde_json::to_string(&CloseActionFile {
                close_action: action,
            })
            .unwrap();
            assert_eq!(parse_close_action(&text), action);
        }
        assert_eq!(parse_close_action(r#"{"close_action":"tray"}"#), CloseAction::Tray);
        assert_eq!(parse_close_action(""), CloseAction::Ask);
        assert_eq!(parse_close_action("not json"), CloseAction::Ask);
        assert_eq!(parse_close_action(r#"{"close_action":"hide"}"#), CloseAction::Ask);
    }

    #[test]
    fn close_menu_ids_map_back_to_actions() {
        for action in CloseAction::ALL {
            assert_eq!(CloseAction::from_menu_id(action.menu_id()), Some(action));
        }
        assert_eq!(CloseAction::from_menu_id(MENU_SHOW), None);
    }

    #[test]
    fn pet_sits_in_the_bottom_right_corner_of_the_work_area() {
        // 1920×1080、任务栏占底部 48 像素的主屏
        let work_area = PhysicalRect {
            position: PhysicalPosition::new(0, 0),
            size: PhysicalSize::new(1920, 1032),
        };
        assert_eq!(pet_position(&work_area, 1.0), PhysicalPosition::new(1744, 856));
        // 150% 缩放:窗口和边距都按物理像素放大
        assert_eq!(pet_position(&work_area, 1.5), PhysicalPosition::new(1656, 768));
        // 副屏在主屏左边、坐标为负
        let left = PhysicalRect {
            position: PhysicalPosition::new(-2560, 0),
            size: PhysicalSize::new(2560, 1400),
        };
        assert_eq!(pet_position(&left, 2.0), PhysicalPosition::new(-352, 1048));
    }
}
