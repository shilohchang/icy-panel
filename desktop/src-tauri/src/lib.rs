// IcyPanel 桌面客户端（Tauri 2）
//
// 安全要点：
// 1. 所有网络请求都在 Rust 侧完成，渲染进程不接触令牌，也不接触证书私钥；
// 2. 设备证书（mTLS）从本地配置目录读取，随每个请求发送；
// 3. 会话令牌只保存在进程内存，退出即失效。

use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State};

/// 通行密钥登录对话框的窗口标签（capabilities 里按此标签授权）
const PASSKEY_WINDOW: &str = "passkey";
/// 对话框把结果回传给主窗口的事件名
const PASSKEY_EVENT: &str = "passkey:result";

pub struct AppState {
    token: Mutex<Option<String>>,
    /// 对话框关闭前写入的结论；由窗口销毁事件取走并转发给主窗口
    passkey_result: Mutex<Option<bool>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    pub base_url: String,
    pub insecure_tls: bool,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            base_url: "https://127.0.0.1:8443".to_string(),
            insecure_tls: true,
        }
    }
}

fn home_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("无法定位配置目录：{e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建配置目录：{e}"))?;
    Ok(dir)
}

fn read_config(app: &AppHandle) -> AppConfig {
    let Ok(dir) = home_dir(app) else {
        return AppConfig::default();
    };
    let file = dir.join("config.json");
    if let Ok(text) = fs::read_to_string(&file) {
        if let Ok(cfg) = serde_json::from_str::<AppConfig>(&text) {
            return cfg;
        }
    }
    AppConfig::default()
}

fn write_config(app: &AppHandle, cfg: &AppConfig) -> Result<(), String> {
    let dir = home_dir(app)?;
    let text = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    fs::write(dir.join("config.json"), text).map_err(|e| format!("保存配置失败：{e}"))
}

fn http_client(app: &AppHandle) -> Result<reqwest::Client, String> {
    let cfg = read_config(app);
    let dir = home_dir(app)?;
    let mut builder = reqwest::Client::builder()
        .danger_accept_invalid_certs(cfg.insecure_tls)
        .timeout(Duration::from_secs(30))
        .user_agent("IcyPanel-Desktop/1.0");

    let cert = dir.join("device.crt");
    let key = dir.join("device.key");
    if cert.exists() && key.exists() {
        let mut pem = fs::read(&key).map_err(|e| format!("读取设备私钥失败：{e}"))?;
        pem.extend_from_slice(&fs::read(&cert).map_err(|e| format!("读取设备证书失败：{e}"))?);
        let identity = reqwest::Identity::from_pem(&pem)
            .map_err(|e| format!("设备证书格式无效：{e}"))?;
        builder = builder.identity(identity);
    }
    builder.build().map_err(|e| format!("网络客户端初始化失败：{e}"))
}

fn friendly(err: reqwest::Error) -> String {
    if err.is_timeout() {
        return "连接网关超时，请检查地址与网络".to_string();
    }
    if err.is_connect() {
        return "无法连接网关，请确认地址、端口与证书是否有效".to_string();
    }
    format!("请求失败：{err}")
}

async fn call(
    app: &AppHandle,
    method: &str,
    path: &str,
    body: Option<Value>,
    token: Option<String>,
) -> Result<Value, String> {
    let cfg = read_config(app);
    let base = cfg.base_url.trim_end_matches('/').to_string();
    let url = format!("{base}{path}");
    let client = http_client(app)?;
    let mut req = match method.to_uppercase().as_str() {
        "POST" => client.post(url.as_str()),
        "DELETE" => client.delete(url.as_str()),
        "PATCH" => client.patch(url.as_str()),
        _ => client.get(url.as_str()),
    };
    if let Some(t) = token {
        req = req.bearer_auth(t);
    }
    if let Some(b) = body {
        req = req.json(&b);
    }

    let res = req.send().await.map_err(friendly)?;
    let status = res.status().as_u16();
    let text = res.text().await.map_err(|e| format!("读取响应失败：{e}"))?;
    let mut value: Value = serde_json::from_str(&text).unwrap_or_else(|_| json!({ "raw": text }));

    if !(200..300).contains(&status) && value.get("ok").is_none() {
        value = json!({
            "ok": false,
            "status": status,
            "error": { "code": "http_error", "message": format!("网关返回 HTTP {status}") }
        });
    }
    Ok(value)
}

/* ---------------- 配置 ---------------- */

#[tauri::command]
fn config_get(app: AppHandle) -> AppConfig {
    read_config(&app)
}

#[tauri::command]
fn config_set(app: AppHandle, base_url: String, insecure_tls: bool) -> Result<(), String> {
    if !base_url.starts_with("https://") {
        return Err("网关地址必须以 https:// 开头".to_string());
    }
    let cfg = AppConfig {
        base_url: base_url.trim().trim_end_matches('/').to_string(),
        insecure_tls,
    };
    write_config(&app, &cfg)
}

/* ---------------- 设备证书 ---------------- */

#[tauri::command]
async fn device_status(app: AppHandle) -> Result<Value, String> {
    call(&app, "GET", "/auth/device", None, None).await
}

/// 电脑路径：用激活码直接换设备证书，再在本机浏览器创建通行密钥
#[tauri::command]
async fn enroll(app: AppHandle, code: String, label: Option<String>) -> Result<Value, String> {
    let body = json!({
        "code": code.trim(),
        "label": label.unwrap_or_else(|| "IcyPanel 客户端".to_string()),
    });
    let res = call(&app, "POST", "/enroll", Some(body), None).await?;
    if res.get("ok").and_then(|v| v.as_bool()) != Some(true) {
        return Ok(res);
    }
    let cert = res.get("cert").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let key = res.get("key").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    store_cert(&app, &cert, &key)?;

    let origin = res
        .get("origin")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim_end_matches('/')
        .to_string();
    let enroll_token = res
        .get("enrollToken")
        .and_then(|v| v.as_str())
        .unwrap_or_default()
        .to_string();

    Ok(json!({
        "ok": true,
        "fingerprint": res.get("fingerprint").cloned().unwrap_or(Value::Null),
        "notAfter": res.get("notAfter").cloned().unwrap_or(Value::Null),
        "regUrl": format!("{origin}/auth?reg={enroll_token}"),
    }))
}

/// 把网关返回的证书落到本地（私钥仅 Rust 层可读）
fn store_cert(app: &AppHandle, cert: &str, key: &str) -> Result<(), String> {
    if cert.is_empty() || key.is_empty() {
        return Err("网关未返回有效证书".to_string());
    }
    let dir = home_dir(app)?;
    fs::write(dir.join("device.crt"), cert).map_err(|e| format!("写入证书失败：{e}"))?;
    fs::write(dir.join("device.key"), key).map_err(|e| format!("写入私钥失败：{e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(dir.join("device.key"), fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

/* ---------------- 手机扫码激活 ---------------- */

#[tauri::command]
async fn activate_start(app: AppHandle, code: String, label: Option<String>) -> Result<Value, String> {
    let body = json!({
        "code": code.trim(),
        "label": label.unwrap_or_else(|| "IcyPanel 客户端".to_string()),
    });
    call(&app, "POST", "/activate/start", Some(body), None).await
}

/// 新设备自助扫码绑定：不需要激活码，手机用已有通行密钥确认后为本机签发证书。
/// 出票接口不要求客户端证书，因此全新安装的客户端也能拿到二维码。
#[tauri::command]
async fn scan_start(app: AppHandle, label: Option<String>) -> Result<Value, String> {
    let body = json!({
        "label": label.unwrap_or_else(|| "IcyPanel 客户端".to_string()),
    });
    call(&app, "POST", "/auth/scan/begin", Some(body), None).await
}

/// 轮询激活结果；通过后保存证书并自动持有会话令牌
#[tauri::command]
async fn activate_poll(
    app: AppHandle,
    state: State<'_, AppState>,
    ticket: String,
    claim_secret: String,
) -> Result<Value, String> {
    let body = json!({ "ticket": ticket, "claimSecret": claim_secret });
    let res = call(&app, "POST", "/activate/poll", Some(body), None).await?;
    let status = res.get("status").and_then(|v| v.as_str()).unwrap_or("");
    if status != "approved" {
        return Ok(json!({ "ok": res.get("ok").cloned().unwrap_or(Value::Bool(true)), "status": status }));
    }
    let cert = res.get("cert").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let key = res.get("key").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    store_cert(&app, &cert, &key)?;
    if let Some(token) = res.get("token").and_then(|v| v.as_str()) {
        *state.token.lock().unwrap() = Some(token.to_string());
    }
    // 证书与私钥不回传渲染层
    Ok(json!({
        "ok": true,
        "status": "approved",
        "fingerprint": res.get("fingerprint").cloned().unwrap_or(Value::Null),
        "notAfter": res.get("notAfter").cloned().unwrap_or(Value::Null),
        "username": res.get("username").cloned().unwrap_or(Value::Null),
    }))
}

#[tauri::command]
fn device_reset(app: AppHandle) -> Result<(), String> {
    let dir = home_dir(&app)?;
    for f in ["device.crt", "device.key"] {
        let p = dir.join(f);
        if p.exists() {
            fs::remove_file(p).map_err(|e| format!("删除失败：{e}"))?;
        }
    }
    Ok(())
}

/* ---------------- 登录 ---------------- */

#[tauri::command]
async fn begin_login(app: AppHandle, open_browser: Option<bool>) -> Result<Value, String> {
    let res = call(&app, "POST", "/auth/desktop/ticket", None, None).await?;
    if res.get("ok").and_then(|v| v.as_bool()) != Some(true) {
        return Ok(res);
    }
    if open_browser.unwrap_or(true) {
        if let Some(url) = res.get("url").and_then(|v| v.as_str()) {
            open_external(url.to_string())?;
        }
    }
    Ok(json!({
        "ok": true,
        "ticket": res.get("ticket").cloned().unwrap_or(Value::Null),
        "expiresIn": res.get("expiresIn").cloned().unwrap_or(Value::Null),
        "url": res.get("url").cloned().unwrap_or(Value::Null),
    }))
}

#[tauri::command]
async fn poll_login(
    app: AppHandle,
    state: State<'_, AppState>,
    ticket: String,
) -> Result<Value, String> {
    let body = json!({ "ticket": ticket });
    let res = call(&app, "POST", "/auth/desktop/poll", Some(body), None).await?;
    let status = res.get("status").and_then(|v| v.as_str()).unwrap_or("");
    if status == "approved" {
        if let Some(token) = res.get("token").and_then(|v| v.as_str()) {
            *state.token.lock().unwrap() = Some(token.to_string());
        }
        return Ok(json!({ "ok": true, "status": "approved" }));
    }
    Ok(json!({ "ok": true, "status": if status.is_empty() { "pending" } else { status } }))
}

#[tauri::command]
fn logout(state: State<'_, AppState>) {
    *state.token.lock().unwrap() = None;
}

#[tauri::command]
fn session_alive(state: State<'_, AppState>) -> bool {
    state.token.lock().unwrap().is_some()
}

/* ---------------- 通行密钥登录（系统对话框） ---------------- */

/// 向网关申请一张登录票据；二维码由客户端渲染，手机或本机浏览器负责确认身份
#[tauri::command]
async fn passkey_ticket(app: AppHandle) -> Result<Value, String> {
    let res = call(&app, "POST", "/auth/desktop/ticket", None, None).await?;
    if res.get("ok").and_then(|v| v.as_bool()) != Some(true) {
        return Ok(res);
    }
    Ok(json!({
        "ok": true,
        "ticket": res.get("ticket").cloned().unwrap_or(Value::Null),
        "url": res.get("url").cloned().unwrap_or(Value::Null),
        "expiresIn": res.get("expiresIn").cloned().unwrap_or(json!(180)),
    }))
}

/// 弹出独立的系统对话框窗口展示 passkey 二维码。
/// 窗口挂在主窗口之上（owned window），不进任务栏，关闭后由销毁事件回传结果。
///
/// 必须是 async 命令：同步命令跑在主线程上，而 `WebviewWindowBuilder::build()`
/// 内部要把创建请求投递回主线程并等待完成，直接在主线程里调用会自锁——
/// 表现就是弹出一个 about:blank 的白窗口、点 X 也关不掉。
#[tauri::command]
async fn passkey_dialog(
    app: AppHandle,
    ticket: String,
    url: String,
    expires_in: Option<u64>,
) -> Result<(), String> {
    // 已有一个对话框时直接聚焦，避免重复开窗
    for (label, win) in app.webview_windows() {
        if label == PASSKEY_WINDOW {
            let _ = win.unminimize();
            let _ = win.set_focus();
            return Ok(());
        }
    }

    let data = json!({
        "ticket": ticket,
        "url": url,
        "expiresIn": expires_in.unwrap_or(180),
    });

    let mut builder = tauri::WebviewWindowBuilder::new(
        &app,
        PASSKEY_WINDOW,
        tauri::WebviewUrl::App("index.html".into()),
    )
    .title("IcyPanel · 通行密钥登录")
    .inner_size(430.0, 620.0)
    .min_inner_size(430.0, 620.0)
    .resizable(false)
    .maximizable(false)
    .minimizable(false)
    .skip_taskbar(true)
    .center()
    .focused(true)
    .initialization_script(format!(
        "window.__ICYPANEL_PASSKEY__ = {};",
        serde_json::to_string(&data).map_err(|e| e.to_string())?
    ));

    if let Some(main) = app.get_webview_window("main") {
        builder = builder
            .parent(&main)
            .map_err(|e| format!("无法挂载登录对话框：{e}"))?;
    }

    builder
        .build()
        .map_err(|e| format!("无法打开登录对话框：{e}"))?;
    Ok(())
}

/// 对话框侧调用：记录结论并关闭自己；结果在窗口销毁时转发给主窗口。
/// 同样必须是 async：同步命令在主线程里关闭自己会重入窗口过程，导致消息循环异常退出。
#[tauri::command]
async fn passkey_finish(
    state: State<'_, AppState>,
    window: tauri::WebviewWindow,
    approved: bool,
) -> Result<(), String> {
    if let Ok(mut slot) = state.passkey_result.lock() {
        *slot = Some(approved);
    }
    window.close().map_err(|e| e.to_string())
}

/* ---------------- 业务请求（令牌不外泄到前端） ---------------- */

#[tauri::command]
async fn api(
    app: AppHandle,
    state: State<'_, AppState>,
    method: String,
    path: String,
    body: Option<Value>,
) -> Result<Value, String> {
    if !path.starts_with('/') {
        return Err("非法路径".to_string());
    }
    let token = state.token.lock().unwrap().clone();
    let res = call(&app, &method, &path, body, token).await?;
    let code = res
        .get("error")
        .and_then(|e| e.get("code"))
        .and_then(|c| c.as_str())
        .unwrap_or("");
    if code == "unauthorized" || code == "device_revoked" || code == "mtls_required" {
        *state.token.lock().unwrap() = None;
    }
    Ok(res)
}

/* ---------------- 窗口尺寸 ---------------- */

/// 登录界面用竖版小窗，进入控制台后切成横版
#[tauri::command]
fn set_window_mode(app: AppHandle, mode: String) -> Result<(), String> {
    use tauri::{LogicalSize, Size};
    let win = app.get_webview_window("main").ok_or("窗口不存在")?;
    let (w, h, min_w, min_h) = if mode == "login" {
        (320.0, 460.0, 320.0, 440.0)
    } else {
        (1200.0, 800.0, 960.0, 640.0)
    };
    win.set_min_size(Some(Size::Logical(LogicalSize::new(min_w, min_h))))
        .map_err(|e| e.to_string())?;
    win.set_size(Size::Logical(LogicalSize::new(w, h)))
        .map_err(|e| e.to_string())?;
    win.center().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn close_window(app: AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.close();
    }
}

/* ---------------- 打开系统浏览器 ---------------- */

#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("仅允许打开 http(s) 链接".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &url])
            .spawn()
            .map_err(|e| format!("打开浏览器失败：{e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&url)
            .spawn()
            .map_err(|e| format!("打开浏览器失败：{e}"))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&url)
            .spawn()
            .map_err(|e| format!("打开浏览器失败：{e}"))?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AppState {
            token: Mutex::new(None),
            passkey_result: Mutex::new(None),
        })
        .on_window_event(|window, event| {
            if window.label() != PASSKEY_WINDOW {
                return;
            }
            if let tauri::WindowEvent::Destroyed = event {
                let approved = window
                    .state::<AppState>()
                    .passkey_result
                    .lock()
                    .ok()
                    .and_then(|mut slot| slot.take())
                    .unwrap_or(false);
                let _ = window
                    .app_handle()
                    .emit_to("main", PASSKEY_EVENT, json!({ "approved": approved }));
            }
        })
        .invoke_handler(tauri::generate_handler![
            config_get,
            config_set,
            device_status,
            enroll,
            activate_start,
            scan_start,
            activate_poll,
            device_reset,
            begin_login,
            poll_login,
            logout,
            session_alive,
            passkey_ticket,
            passkey_dialog,
            passkey_finish,
            api,
            set_window_mode,
            close_window,
            open_external
        ])
        .run(tauri::generate_context!())
        .expect("IcyPanel 启动失败");
}
