//! 「Google 趋势」的取数窗口:一个不显示的窗口,打开 Google 官方的嵌入图表页,把页面自己取回来的那份数据
//! 交给前端解析(src/features/trends/trendsCharts.ts)。一次只开一页,几分钟没人取就关掉。
//! 没有给它配 remote capability,窗口里的网页调不到爪爪的命令。

use std::sync::{mpsc, Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{
    webview::PageLoadEvent, AppHandle, Manager, Url, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

const WINDOW_LABEL: &str = "trends-chart";
/// 全新的浏览器环境直接打开图表会被拒绝(429),先打开趋势首页拿到 cookie。
const HOME_URL: &str = "https://trends.google.com/trends/?geo=US&hl=zh-CN";
const CHART_PREFIX: &str = "https://trends.google.com/trends/embed/explore/";
const TRENDS_PREFIX: &str = "https://trends.google.com/trends/";
const DATA_PREFIX: &str = "https://trends.google.com/trends/api/widgetdata/";
const REFUSED: i32 = 429;

const HOME_TIMEOUT: Duration = Duration::from_secs(15);
const CHART_TIMEOUT: Duration = Duration::from_secs(12);
/// 窗口留着要占一百多兆内存。
const IDLE: Duration = Duration::from_secs(180);

/// 图表页取回来的数据。status 是 429 时页面被拒绝,没有 body。
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ChartData {
    status: i32,
    body: String,
}

/// 正在等数据的那一次。
type Waiting = Arc<Mutex<Option<mpsc::Sender<ChartData>>>>;

#[derive(Default)]
pub struct TrendsChartState {
    /// 拿着它才能用窗口,所以一次只开一页。
    turn: Mutex<()>,
    waiting: Waiting,
    used_at: Mutex<Option<Instant>>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

/// 打开一张图表,等页面取到数据。前端给的地址只认 Google 趋势的嵌入图表。
#[tauri::command]
pub async fn load_trends_chart(app: AppHandle, url: String) -> Result<ChartData, String> {
    // 建窗和等页面都会阻塞,放到专门跑阻塞任务的线程上
    tauri::async_runtime::spawn_blocking(move || load(&app, &url))
        .await
        .map_err(|e| e.to_string())?
}

fn load(app: &AppHandle, url: &str) -> Result<ChartData, String> {
    let url = chart_url(url)?;
    let state = app.state::<TrendsChartState>();
    let _turn = lock(&state.turn);
    *lock(&state.used_at) = Some(Instant::now());
    let window = match app.get_webview_window(WINDOW_LABEL) {
        Some(window) => window,
        None => open_window(app, &state.waiting)?,
    };
    let (sender, receiver) = mpsc::channel();
    *lock(&state.waiting) = Some(sender);
    let result = window.navigate(url).map_err(|e| e.to_string()).and_then(|()| {
        receiver
            .recv_timeout(CHART_TIMEOUT)
            .map_err(|_| "图表页没有取到数据".to_string())
    });
    *lock(&state.waiting) = None;
    *lock(&state.used_at) = Some(Instant::now());
    if result.is_err() {
        // 离开这一页,它晚到的数据才不会被当成下一张图的
        let _ = window.navigate(Url::parse("about:blank").expect("常量地址"));
    }
    result
}

fn chart_url(url: &str) -> Result<Url, String> {
    if !url.starts_with(CHART_PREFIX) {
        return Err("不是 Google 趋势的图表地址".to_string());
    }
    Url::parse(url).map_err(|e| e.to_string())
}

fn open_window(app: &AppHandle, waiting: &Waiting) -> Result<WebviewWindow, String> {
    let (loaded, home) = mpsc::channel();
    let window = WebviewWindowBuilder::new(
        app,
        WINDOW_LABEL,
        WebviewUrl::External(Url::parse(HOME_URL).expect("常量地址")),
    )
    .title("Google 趋势")
    .inner_size(1000.0, 700.0)
    .visible(false)
    .focused(false)
    .skip_taskbar(true)
    .on_page_load(move |_, payload| {
        if payload.event() == PageLoadEvent::Finished {
            let _ = loaded.send(());
        }
    })
    .build()
    .map_err(|e| e.to_string())?;
    let (watched, watch) = mpsc::channel();
    let waiting = waiting.clone();
    window
        .with_webview(move |webview| {
            let _ = watched.send(platform::watch(&webview, waiting));
        })
        .map_err(|e| e.to_string())?;
    watch.recv().map_err(|e| e.to_string())??;
    // 首页没打开也接着试:cookie 多半还在
    let _ = home.recv_timeout(HOME_TIMEOUT);
    close_when_idle(app.clone());
    Ok(window)
}

fn close_when_idle(app: AppHandle) {
    std::thread::spawn(move || {
        let state = app.state::<TrendsChartState>();
        loop {
            std::thread::sleep(IDLE);
            let _turn = lock(&state.turn);
            let used = *lock(&state.used_at);
            if used.is_some_and(|at| at.elapsed() < IDLE) {
                continue;
            }
            if let Some(window) = app.get_webview_window(WINDOW_LABEL) {
                let _ = window.destroy();
            }
            return;
        }
    });
}

#[derive(Debug, PartialEq)]
enum Response {
    Data,
    Refused,
    Other,
}

/// 图表页和它取数据的接口都可能回 429。
fn classify(url: &str, status: i32) -> Response {
    if status == REFUSED && url.starts_with(TRENDS_PREFIX) {
        Response::Refused
    } else if url.starts_with(DATA_PREFIX) {
        Response::Data
    } else {
        Response::Other
    }
}

fn finish(waiting: &Waiting, data: ChartData) {
    if let Some(sender) = lock(waiting).take() {
        let _ = sender.send(data);
    }
}

#[cfg(windows)]
mod platform {
    use tauri::webview::PlatformWebview;
    use webview2_com::{
        take_pwstr, Microsoft::Web::WebView2::Win32::ICoreWebView2_2,
        WebResourceResponseReceivedEventHandler, WebResourceResponseViewGetContentCompletedHandler,
    };
    use windows::core::{Interface, PWSTR};
    use windows::Win32::System::Com::IStream;

    use super::{classify, finish, ChartData, Response, Waiting};

    /// 看着页面收到的响应,把图表数据交给正在等的那一次。
    pub fn watch(webview: &PlatformWebview, waiting: Waiting) -> Result<(), String> {
        let received = WebResourceResponseReceivedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            unsafe {
                let mut url = PWSTR::null();
                args.Request()?.Uri(&mut url)?;
                let response = args.Response()?;
                let mut status = 0;
                response.StatusCode(&mut status)?;
                match classify(&take_pwstr(url), status) {
                    Response::Other => {}
                    Response::Refused => finish(&waiting, ChartData { status, body: String::new() }),
                    Response::Data => {
                        let waiting = waiting.clone();
                        response.GetContent(&WebResourceResponseViewGetContentCompletedHandler::create(
                            Box::new(move |result, stream| {
                                let body = match (result, stream) {
                                    (Ok(()), Some(stream)) => read(&stream),
                                    _ => String::new(),
                                };
                                finish(&waiting, ChartData { status, body });
                                Ok(())
                            }),
                        ))?;
                    }
                }
            }
            Ok(())
        }));
        let mut token = 0;
        unsafe {
            webview
                .controller()
                .CoreWebView2()
                .and_then(|core| core.cast::<ICoreWebView2_2>())
                .and_then(|core| core.add_WebResourceResponseReceived(&received, &mut token))
                .map_err(|e| e.to_string())
        }
    }

    unsafe fn read(stream: &IStream) -> String {
        let mut bytes = Vec::new();
        let mut chunk = [0u8; 16 * 1024];
        loop {
            let mut count = 0;
            let result = stream.Read(
                chunk.as_mut_ptr().cast(),
                chunk.len() as u32,
                Some(&mut count),
            );
            if result.is_err() || count == 0 {
                return String::from_utf8_lossy(&bytes).into_owned();
            }
            bytes.extend_from_slice(&chunk[..count as usize]);
        }
    }
}

#[cfg(not(windows))]
mod platform {
    pub fn watch(
        _webview: &tauri::webview::PlatformWebview,
        _waiting: super::Waiting,
    ) -> Result<(), String> {
        Err("这个系统上不能在后台取图表".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_embedded_charts_are_opened() {
        assert!(chart_url("https://trends.google.com/trends/embed/explore/TIMESERIES?req=%7B%7D&tz=-540").is_ok());
        assert!(chart_url("https://trends.google.com/trends/explore?q=a").is_err());
        assert!(chart_url("https://example.com/https://trends.google.com/trends/embed/explore/").is_err());
        assert!(chart_url("file:///C:/Windows/win.ini").is_err());
    }

    #[test]
    fn picks_the_chart_data_and_refusals_out_of_the_page_traffic() {
        let data = "https://trends.google.com/trends/api/widgetdata/multiline?hl=zh-CN&token=x";
        assert_eq!(classify(data, 200), Response::Data);
        assert_eq!(classify(data, 429), Response::Refused);
        let chart = "https://trends.google.com/trends/embed/explore/TIMESERIES?req=x";
        assert_eq!(classify(chart, 200), Response::Other);
        assert_eq!(classify(chart, 429), Response::Refused);
        assert_eq!(classify("https://ssl.gstatic.com/trends_nrtr/embed.js", 200), Response::Other);
        assert_eq!(classify("https://www.google-analytics.com/collect", 429), Response::Other);
    }

    #[test]
    fn data_goes_to_whoever_is_waiting_and_only_once() {
        let waiting = Waiting::default();
        let page = |body: &str| ChartData { status: 200, body: body.to_string() };
        finish(&waiting, page("没人等的时候丢掉"));
        let (sender, receiver) = mpsc::channel();
        *lock(&waiting) = Some(sender);
        finish(&waiting, page("第一份"));
        finish(&waiting, page("第二份"));
        assert_eq!(receiver.recv(), Ok(page("第一份")));
        assert!(receiver.recv().is_err());
    }
}
