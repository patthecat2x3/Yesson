#[cfg(desktop)]
mod host_manager;
mod local_blobs;
mod updater;

#[cfg(desktop)]
use host_manager::{
    DataDirPickResult, DataDirValidationResult, HostConfig, HostLogComponent, HostLogEntry,
    HostManager, HostPortAllocation, HostStatusSnapshot, LanStatusSummary, LocalDbInfo,
    SwitchBindModeRequest,
};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
#[cfg(desktop)]
use std::sync::Arc;
use std::sync::Mutex;
use std::time::{Duration, Instant};
#[cfg(desktop)]
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
#[cfg(desktop)]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
#[cfg(desktop)]
use tauri::WindowEvent;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_deep_link::DeepLinkExt;
#[cfg(desktop)]
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_notification::NotificationExt;

const DEFAULT_QUICK_SEARCH_SHORTCUT: &str = "CmdOrControl+Shift+Space";
const DEFAULT_QUICK_CAPTURE_SHORTCUT: &str = "CmdOrControl+Shift+K";
const DEEP_LINK_DEDUP_WINDOW: Duration = Duration::from_millis(500);

/// Document-start WebView init script that evicts any legacy PWA Service Worker
/// (e.g. cached v1.0.0 bundles) and purges `yesson-*` Cache Storage entries before
/// stale `<script>` tags execute. Strictly preserves IndexedDB and Local Storage.
pub const LEGACY_SW_CLEANUP_INIT_SCRIPT: &str = r#"(function () {
  try {
    if (window.top !== window) return;
    var GUARD_KEY = '__yesson_sw_evicted_v1__';
    var sw = navigator && navigator.serviceWorker;
    var hadController = Boolean(sw && sw.controller);
    var hadRegistration = false;
    var tasks = [];

    if (sw && typeof sw.getRegistrations === 'function') {
      tasks.push(
        sw
          .getRegistrations()
          .then(function (regs) {
            if (regs && regs.length > 0) {
              hadRegistration = true;
              return Promise.all(
                regs.map(function (reg) {
                  return reg.unregister().catch(function () {
                    return false;
                  });
                })
              );
            }
          })
          .catch(function () {})
      );
    }

    if (typeof caches !== 'undefined' && caches && typeof caches.keys === 'function') {
      tasks.push(
        caches
          .keys()
          .then(function (keys) {
            var yessonKeys = (keys || []).filter(function (k) {
              return typeof k === 'string' && k.indexOf('yesson-') === 0;
            });
            return Promise.all(
              yessonKeys.map(function (k) {
                return caches.delete(k).catch(function () {
                  return false;
                });
              })
            );
          })
          .catch(function () {})
      );
    }

    if (tasks.length > 0) {
      Promise.all(tasks)
        .then(function () {
          if (!hadController && !hadRegistration) return;
          var alreadyReloaded = false;
          try {
            alreadyReloaded = sessionStorage.getItem(GUARD_KEY) === '1';
          } catch (_) {
            alreadyReloaded = true;
          }
          if (!alreadyReloaded) {
            try {
              sessionStorage.setItem(GUARD_KEY, '1');
            } catch (_) {}
            window.location.reload();
          }
        })
        .catch(function () {});
    }
  } catch (_) {}
})();"#;

fn default_auto_check_updates() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ServerProfile {
    pub id: String,
    pub name: String,
    pub url: String,
    pub ws_url: Option<String>,
    pub last_connected_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DesktopConfig {
    pub active_server_url: Option<String>,
    pub active_ws_url: Option<String>,
    pub profiles: Vec<ServerProfile>,
    pub quick_search_shortcut: String,
    pub quick_capture_shortcut: String,
    pub close_to_tray: bool,
    pub native_notifications: bool,
    pub onboarding_completed: bool,
    #[serde(default = "default_auto_check_updates")]
    pub auto_check_updates: bool,
}

impl Default for DesktopConfig {
    fn default() -> Self {
        Self {
            active_server_url: None,
            active_ws_url: None,
            profiles: Vec::new(),
            quick_search_shortcut: DEFAULT_QUICK_SEARCH_SHORTCUT.to_string(),
            quick_capture_shortcut: DEFAULT_QUICK_CAPTURE_SHORTCUT.to_string(),
            close_to_tray: true,
            native_notifications: true,
            onboarding_completed: false,
            auto_check_updates: true,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerProbeResult {
    pub ok: bool,
    pub normalized_url: String,
    pub latency_ms: u64,
    pub version: Option<String>,
    pub health_status: Option<String>,
    pub error: Option<String>,
}

struct DeepLinkTracker {
    pending: Option<String>,
    frontend_ready: bool,
    last_dispatched: Option<(String, Instant)>,
}

pub(crate) struct DesktopState {
    pub(crate) config: Mutex<DesktopConfig>,
    deep_link: Mutex<DeepLinkTracker>,
}

pub fn normalize_self_hosted_url(raw_url: &str) -> Result<String, String> {
    let trimmed = raw_url.trim().trim_end_matches('/');
    let parsed = url::Url::parse(trimmed)
        .map_err(|_| "Enter a valid http:// or https:// self-hosted server URL".to_string())?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("Enter a valid http:// or https:// self-hosted server URL".to_string());
    }
    if parsed.host_str().is_none() {
        return Err("Server URL must include a hostname or IP address".to_string());
    }
    Ok(parsed.as_str().trim_end_matches('/').to_string())
}

#[cfg(desktop)]
fn validate_shortcut_pair(quick_search: &str, quick_capture: &str) -> Result<(), String> {
    let qs = quick_search.trim();
    let qc = quick_capture.trim();
    if !qs.is_empty() && !qc.is_empty() && qs.eq_ignore_ascii_case(qc) {
        return Err("Quick Search and Quick Capture shortcuts must be different".to_string());
    }
    if !qs.is_empty() {
        qs.parse::<Shortcut>()
            .map_err(|e| format!("Invalid Quick Search shortcut '{qs}': {e}"))?;
    }
    if !qc.is_empty() {
        qc.parse::<Shortcut>()
            .map_err(|e| format!("Invalid Quick Capture shortcut '{qc}': {e}"))?;
    }
    Ok(())
}

fn config_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Failed to resolve config dir: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create config dir: {e}"))?;
    Ok(dir.join("desktop-config.json"))
}

fn load_config_from_disk(app: &AppHandle) -> DesktopConfig {
    let Ok(path) = config_file_path(app) else {
        return DesktopConfig::default();
    };
    let Ok(raw) = fs::read_to_string(path) else {
        return DesktopConfig::default();
    };
    serde_json::from_str::<DesktopConfig>(&raw).unwrap_or_default()
}

fn persist_config_to_disk(app: &AppHandle, cfg: &DesktopConfig) -> Result<(), String> {
    let path = config_file_path(app)?;
    let serialized = serde_json::to_string_pretty(cfg)
        .map_err(|e| format!("Failed to serialize config: {e}"))?;
    fs::write(path, serialized).map_err(|e| format!("Failed to write config: {e}"))
}

fn reveal_main_window(app: &AppHandle) {
    #[cfg(desktop)]
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
    }
}

#[cfg(desktop)]
fn register_global_shortcuts(
    app: &AppHandle,
    quick_search: &str,
    quick_capture: &str,
) -> Result<(), String> {
    validate_shortcut_pair(quick_search, quick_capture)?;

    let gs = app.global_shortcut();
    let _ = gs.unregister_all();

    if !quick_search.trim().is_empty() {
        let parsed: Shortcut = quick_search
            .trim()
            .parse()
            .map_err(|e| format!("Invalid Quick Search shortcut '{quick_search}': {e}"))?;
        gs.on_shortcut(parsed, |app_handle, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                reveal_main_window(app_handle);
                let _ = app_handle.emit("yesson://open-quick-search", ());
            }
        })
        .map_err(|e| format!("Failed to register Quick Search shortcut '{quick_search}': {e}"))?;
    }

    if !quick_capture.trim().is_empty() {
        let parsed: Shortcut = quick_capture
            .trim()
            .parse()
            .map_err(|e| format!("Invalid Quick Capture shortcut '{quick_capture}': {e}"))?;
        gs.on_shortcut(parsed, |app_handle, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                reveal_main_window(app_handle);
                let _ = app_handle.emit("yesson://open-quick-capture", ());
            }
        })
        .map_err(|e| format!("Failed to register Quick Capture shortcut '{quick_capture}': {e}"))?;
    }

    Ok(())
}

#[tauri::command]
fn desktop_get_config(state: State<'_, DesktopState>) -> Result<DesktopConfig, String> {
    state
        .config
        .lock()
        .map(|g| g.clone())
        .map_err(|_| "Config mutex poisoned".to_string())
}

#[tauri::command]
fn desktop_save_config(
    app: AppHandle,
    state: State<'_, DesktopState>,
    config: DesktopConfig,
) -> Result<DesktopConfig, String> {
    persist_config_to_disk(&app, &config)?;
    let mut guard = state
        .config
        .lock()
        .map_err(|_| "Config mutex poisoned".to_string())?;
    *guard = config.clone();
    Ok(config)
}

#[cfg(desktop)]
#[tauri::command]
fn desktop_update_shortcuts(
    app: AppHandle,
    state: State<'_, DesktopState>,
    quick_search_shortcut: String,
    quick_capture_shortcut: String,
) -> Result<DesktopConfig, String> {
    validate_shortcut_pair(&quick_search_shortcut, &quick_capture_shortcut)?;
    let (prev_search, prev_capture) = {
        let guard = state
            .config
            .lock()
            .map_err(|_| "Config mutex poisoned".to_string())?;
        (
            guard.quick_search_shortcut.clone(),
            guard.quick_capture_shortcut.clone(),
        )
    };

    if let Err(err) = register_global_shortcuts(&app, &quick_search_shortcut, &quick_capture_shortcut)
    {
        // Roll back to previous active shortcuts so the user is never left without bindings
        let _ = register_global_shortcuts(&app, &prev_search, &prev_capture);
        return Err(err);
    }

    let updated = {
        let mut guard = state
            .config
            .lock()
            .map_err(|_| "Config mutex poisoned".to_string())?;
        guard.quick_search_shortcut = quick_search_shortcut.trim().to_string();
        guard.quick_capture_shortcut = quick_capture_shortcut.trim().to_string();
        guard.clone()
    };
    persist_config_to_disk(&app, &updated)?;
    Ok(updated)
}

#[tauri::command]
async fn desktop_test_server(raw_url: String) -> ServerProbeResult {
    let base = match normalize_self_hosted_url(&raw_url) {
        Ok(u) => u,
        Err(err) => {
            return ServerProbeResult {
                ok: false,
                normalized_url: raw_url.trim().trim_end_matches('/').to_string(),
                latency_ms: 0,
                version: None,
                health_status: None,
                error: Some(err),
            };
        }
    };

    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(6))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            return ServerProbeResult {
                ok: false,
                normalized_url: base,
                latency_ms: 0,
                version: None,
                health_status: None,
                error: Some(format!("HTTP client init failed: {e}")),
            };
        }
    };

    let start = Instant::now();
    let health_url = format!("{base}/health");
    match client.get(&health_url).send().await {
        Ok(resp) if resp.status().is_success() => {
            let latency_ms = start.elapsed().as_millis() as u64;
            let body: serde_json::Value = resp.json().await.unwrap_or_default();
            let health_status = body
                .get("status")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let version = body
                .get("version")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            ServerProbeResult {
                ok: true,
                normalized_url: base,
                latency_ms,
                version,
                health_status,
                error: None,
            }
        }
        Ok(resp) => ServerProbeResult {
            ok: false,
            normalized_url: base,
            latency_ms: start.elapsed().as_millis() as u64,
            version: None,
            health_status: None,
            error: Some(format!("Server returned HTTP {}", resp.status().as_u16())),
        },
        Err(e) => ServerProbeResult {
            ok: false,
            normalized_url: base,
            latency_ms: start.elapsed().as_millis() as u64,
            version: None,
            health_status: None,
            error: Some(format!("Connection failed: {e}")),
        },
    }
}

#[tauri::command]
fn desktop_send_notification(
    app: AppHandle,
    state: State<'_, DesktopState>,
    title: String,
    body: String,
) -> Result<(), String> {
    let enabled = state
        .config
        .lock()
        .map(|g| g.native_notifications)
        .unwrap_or(true);
    if !enabled {
        return Ok(());
    }
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|e| format!("Notification failed: {e}"))
}

#[tauri::command]
fn desktop_take_pending_deep_link(state: State<'_, DesktopState>) -> Option<String> {
    state.deep_link.lock().ok().and_then(|mut tracker| {
        tracker.frontend_ready = true;
        tracker.pending.take()
    })
}

#[tauri::command]
fn desktop_show_main_window(app: AppHandle) {
    reveal_main_window(&app);
}

// ---------------------------------------------------------------------------
// Local-Host Lifecycle Controller IPC Commands (ADR-0009 / MS-16 — Desktop Only)
// Operational in bootstrap mode even when yesson-server & Postgres are stopped.
// ---------------------------------------------------------------------------

#[cfg(desktop)]
#[tauri::command]
fn host_get_status(host: State<'_, Arc<HostManager>>) -> Result<HostStatusSnapshot, String> {
    host.get_status()
}

#[cfg(desktop)]
#[tauri::command]
fn host_get_config(host: State<'_, Arc<HostManager>>) -> Result<HostConfig, String> {
    host.get_config()
}

#[cfg(desktop)]
#[tauri::command]
fn host_save_config(
    host: State<'_, Arc<HostManager>>,
    config: serde_json::Value,
) -> Result<HostConfig, String> {
    host.save_config_from_ipc(config)
}

#[cfg(desktop)]
#[tauri::command]
fn host_start(host: State<'_, Arc<HostManager>>) -> Result<HostStatusSnapshot, String> {
    host.start()
}

#[cfg(desktop)]
#[tauri::command]
fn host_stop(host: State<'_, Arc<HostManager>>) -> Result<HostStatusSnapshot, String> {
    host.stop()
}

#[cfg(desktop)]
#[tauri::command]
fn host_restart(host: State<'_, Arc<HostManager>>) -> Result<HostStatusSnapshot, String> {
    host.restart()
}

#[cfg(desktop)]
#[tauri::command]
fn host_switch_bind_mode(
    host: State<'_, Arc<HostManager>>,
    request: SwitchBindModeRequest,
) -> Result<HostStatusSnapshot, String> {
    host.switch_bind_mode(request)
}

#[cfg(desktop)]
#[tauri::command]
fn host_allocate_ports(host: State<'_, Arc<HostManager>>) -> Result<HostPortAllocation, String> {
    host.allocate_ports()
}

#[cfg(desktop)]
#[tauri::command]
fn host_set_data_dir(
    host: State<'_, Arc<HostManager>>,
    path: String,
) -> Result<DataDirValidationResult, String> {
    host.set_data_dir(&path)
}

#[cfg(desktop)]
#[tauri::command]
fn host_pick_data_dir(
    host: State<'_, Arc<HostManager>>,
    apply_selection: Option<bool>,
) -> Result<DataDirPickResult, String> {
    host.pick_data_dir(apply_selection.unwrap_or(false))
}

#[cfg(desktop)]
#[tauri::command]
fn host_get_logs(
    host: State<'_, Arc<HostManager>>,
    since_seq: Option<u64>,
    limit: Option<usize>,
    component: Option<HostLogComponent>,
) -> Result<Vec<HostLogEntry>, String> {
    host.get_logs(since_seq, limit, component)
}

#[cfg(desktop)]
#[tauri::command]
fn host_clear_logs(host: State<'_, Arc<HostManager>>) -> Result<(), String> {
    host.clear_logs()
}

#[cfg(desktop)]
#[tauri::command]
fn host_get_lan_status(host: State<'_, Arc<HostManager>>) -> Result<LanStatusSummary, String> {
    host.get_lan_status()
}

#[cfg(desktop)]
#[tauri::command]
fn host_get_local_db_info(host: State<'_, Arc<HostManager>>) -> Result<LocalDbInfo, String> {
    host.get_local_db_info()
}

#[cfg(desktop)]
#[tauri::command]
fn host_open_data_dir(host: State<'_, Arc<HostManager>>) -> Result<String, String> {
    host.open_data_dir()
}

fn dispatch_deep_link(app: &AppHandle, raw_url: String) {
    reveal_main_window(app);
    let mut should_emit = true;
    if let Some(state) = app.try_state::<DesktopState>() {
        if let Ok(mut tracker) = state.deep_link.lock() {
            let now = Instant::now();
            if let Some((ref prev_url, prev_time)) = tracker.last_dispatched {
                if prev_url == &raw_url && now.duration_since(prev_time) < DEEP_LINK_DEDUP_WINDOW {
                    should_emit = false;
                }
            }
            if should_emit {
                tracker.last_dispatched = Some((raw_url.clone(), now));
                if !tracker.frontend_ready {
                    tracker.pending = Some(raw_url.clone());
                }
            }
        }
    }
    if should_emit {
        let _ = app.emit("yesson://deep-link", raw_url);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    #[cfg(desktop)]
    {
        let mut updater_builder = tauri_plugin_updater::Builder::new();
        if let Some(pubkey) = option_env!("YESSON_TAURI_UPDATER_PUBKEY") {
            if !pubkey.trim().is_empty() {
                updater_builder = updater_builder.pubkey(pubkey.trim().to_string());
            }
        }

        builder = builder
            .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
                reveal_main_window(app);
                if let Some(link) = argv.into_iter().find(|arg| arg.starts_with("yesson://")) {
                    dispatch_deep_link(app, link);
                }
            }))
            .plugin(tauri_plugin_global_shortcut::Builder::new().build())
            .plugin(tauri_plugin_process::init())
            .plugin(updater_builder.build());
    }

    builder = builder
        .register_asynchronous_uri_scheme_protocol(
            "yesson-blob",
            local_blobs::handle_uri_scheme_protocol,
        )
        .plugin(
            tauri::plugin::Builder::<tauri::Wry, ()>::new("yesson-sw-cleanup")
                .js_init_script(LEGACY_SW_CLEANUP_INIT_SCRIPT)
                .build(),
        )
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            let handle = app.handle();
            let initial_cfg = load_config_from_disk(handle);

            // Capture cold-start deep link from CLI args
            let initial_deep_link = std::env::args().find(|a| a.starts_with("yesson://"));

            app.manage(DesktopState {
                config: Mutex::new(initial_cfg.clone()),
                deep_link: Mutex::new(DeepLinkTracker {
                    pending: initial_deep_link,
                    frontend_ready: false,
                    last_dispatched: None,
                }),
            });

            // Listen for OS deep link events (macOS, mobile & runtime)
            let dl_handle = handle.clone();
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    dispatch_deep_link(&dl_handle, url.to_string());
                }
            });

            #[cfg(desktop)]
            {
                // Initialize local-host lifecycle controller in bootstrap mode (ADR-0009)
                let host_config_dir = handle
                    .path()
                    .app_config_dir()
                    .unwrap_or_else(|_| std::env::temp_dir().join("yesson-desktop"));
                let host_data_dir = handle
                    .path()
                    .app_local_data_dir()
                    .unwrap_or_else(|_| host_config_dir.clone())
                    .join("local-host");
                let exe_dir = std::env::current_exe()
                    .ok()
                    .and_then(|p| p.parent().map(|d| d.to_path_buf()));
                let resource_dir = handle.path().resource_dir().ok();
                let host_manager = Arc::new(HostManager::load_or_default_with_bundle(
                    host_config_dir.join("host-config.json"),
                    host_data_dir,
                    exe_dir.as_deref(),
                    resource_dir.as_deref(),
                ));

                let log_emit_handle = handle.clone();
                let status_emit_handle = handle.clone();
                host_manager.set_event_sinks(
                    Some(Arc::new(move |entry| {
                        let _ = log_emit_handle.emit("yesson://host-log", entry);
                    })),
                    Some(Arc::new(move |snapshot| {
                        let _ = status_emit_handle.emit("yesson://host-status", snapshot);
                    })),
                );
                app.manage(host_manager);

                // Register yesson:// protocol handler at runtime for dev/portable installs
                #[cfg(any(target_os = "windows", target_os = "linux"))]
                {
                    let _ = app.deep_link().register("yesson");
                }

                // Register configurable global shortcuts (best-effort on startup)
                let _ = register_global_shortcuts(
                    handle,
                    &initial_cfg.quick_search_shortcut,
                    &initial_cfg.quick_capture_shortcut,
                );

                // Build System Tray
                let open_item =
                    MenuItem::with_id(app, "open", "Open Yesson", true, None::<&str>)?;
                let search_item =
                    MenuItem::with_id(app, "quick_search", "Quick Search", true, None::<&str>)?;
                let capture_item =
                    MenuItem::with_id(app, "quick_capture", "Quick Capture", true, None::<&str>)?;
                let server_item = MenuItem::with_id(
                    app,
                    "switch_server",
                    "Switch Server…",
                    true,
                    None::<&str>,
                )?;
                let sep = PredefinedMenuItem::separator(app)?;
                let quit_item =
                    MenuItem::with_id(app, "quit", "Quit Yesson", true, None::<&str>)?;

                let menu = Menu::with_items(
                    app,
                    &[
                        &open_item,
                        &search_item,
                        &capture_item,
                        &server_item,
                        &sep,
                        &quit_item,
                    ],
                )?;

                let mut tray_builder = TrayIconBuilder::new()
                    .menu(&menu)
                    .tooltip("Yesson")
                    .on_menu_event(|app_handle, event| match event.id.as_ref() {
                        "open" => reveal_main_window(app_handle),
                        "quick_search" => {
                            reveal_main_window(app_handle);
                            let _ = app_handle.emit("yesson://open-quick-search", ());
                        }
                        "quick_capture" => {
                            reveal_main_window(app_handle);
                            let _ = app_handle.emit("yesson://open-quick-capture", ());
                        }
                        "switch_server" => {
                            reveal_main_window(app_handle);
                            let _ = app_handle.emit("yesson://open-server-picker", ());
                        }
                        "quit" => {
                            if let Some(hm) = app_handle.try_state::<Arc<HostManager>>() {
                                let _ = hm.stop();
                            }
                            app_handle.exit(0);
                        }
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            reveal_main_window(tray.app_handle());
                        }
                    });

                if let Some(icon) = app.default_window_icon() {
                    tray_builder = tray_builder.icon(icon.clone());
                }
                let _ = tray_builder.build(app)?;
            }

            Ok(())
        });

    #[cfg(desktop)]
    {
        builder = builder.on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let close_to_tray = window
                    .app_handle()
                    .try_state::<DesktopState>()
                    .and_then(|s| s.config.lock().ok().map(|g| g.close_to_tray))
                    .unwrap_or(true);
                if close_to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        });
    }

    #[cfg(desktop)]
    {
        builder = builder.invoke_handler(tauri::generate_handler![
            desktop_get_config,
            desktop_save_config,
            desktop_update_shortcuts,
            desktop_test_server,
            desktop_send_notification,
            desktop_take_pending_deep_link,
            desktop_show_main_window,
            updater::app_get_platform_info,
            updater::app_check_release_update,
            updater::desktop_check_update,
            updater::desktop_install_update,
            host_get_status,
            host_get_config,
            host_save_config,
            host_start,
            host_stop,
            host_restart,
            host_switch_bind_mode,
            host_allocate_ports,
            host_set_data_dir,
            host_pick_data_dir,
            host_get_logs,
            host_clear_logs,
            host_get_lan_status,
            host_get_local_db_info,
            host_open_data_dir,
            local_blobs::local_blob_put,
            local_blobs::local_blob_delete,
        ]);
    }

    #[cfg(not(desktop))]
    {
        builder = builder.invoke_handler(tauri::generate_handler![
            desktop_get_config,
            desktop_save_config,
            desktop_test_server,
            desktop_send_notification,
            desktop_take_pending_deep_link,
            desktop_show_main_window,
            updater::app_get_platform_info,
            updater::app_check_release_update,
            local_blobs::local_blob_put,
            local_blobs::local_blob_delete,
        ]);
    }

    builder
        .run(tauri::generate_context!())
        .expect("error while running Yesson application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_config_has_zero_hardcoded_cloud_endpoints() {
        let cfg = DesktopConfig::default();
        assert!(cfg.active_server_url.is_none());
        assert!(cfg.active_ws_url.is_none());
        assert!(cfg.profiles.is_empty());
        assert!(!cfg.onboarding_completed);
        assert!(cfg.close_to_tray);
        assert!(cfg.native_notifications);
        assert!(cfg.auto_check_updates);
    }

    #[test]
    fn legacy_desktop_config_json_without_auto_check_updates_defaults_true() {
        let legacy_json = r#"{
            "activeServerUrl": "https://notes.example.com",
            "activeWsUrl": null,
            "profiles": [],
            "quickSearchShortcut": "CmdOrControl+Shift+Space",
            "quickCaptureShortcut": "CmdOrControl+Shift+K",
            "closeToTray": true,
            "nativeNotifications": true,
            "onboardingCompleted": true
        }"#;
        let parsed: DesktopConfig = serde_json::from_str(legacy_json).unwrap();
        assert_eq!(
            parsed.active_server_url.as_deref(),
            Some("https://notes.example.com")
        );
        assert!(parsed.onboarding_completed);
        assert!(parsed.auto_check_updates);
    }

    #[test]
    fn legacy_sw_cleanup_init_script_is_data_safe() {
        assert!(LEGACY_SW_CLEANUP_INIT_SCRIPT.contains("getRegistrations"));
        assert!(LEGACY_SW_CLEANUP_INIT_SCRIPT.contains("unregister"));
        assert!(LEGACY_SW_CLEANUP_INIT_SCRIPT.contains("yesson-"));
        assert!(LEGACY_SW_CLEANUP_INIT_SCRIPT.contains("__yesson_sw_evicted_v1__"));
        assert!(!LEGACY_SW_CLEANUP_INIT_SCRIPT.contains("indexedDB"));
        assert!(!LEGACY_SW_CLEANUP_INIT_SCRIPT.contains("localStorage"));
    }

    #[test]
    fn normalize_self_hosted_url_accepts_http_and_https_only() {
        assert_eq!(
            normalize_self_hosted_url("  http://127.0.0.1:3001/  ").unwrap(),
            "http://127.0.0.1:3001"
        );
        assert_eq!(
            normalize_self_hosted_url("https://notes.my-nas.local:8443///").unwrap(),
            "https://notes.my-nas.local:8443"
        );
        assert!(normalize_self_hosted_url("ftp://example.com").is_err());
        assert!(normalize_self_hosted_url("not-a-url").is_err());
        assert!(normalize_self_hosted_url("").is_err());
    }

    #[cfg(desktop)]
    #[test]
    fn validate_shortcut_pair_rejects_duplicates_and_invalid_tokens() {
        assert!(validate_shortcut_pair(
            DEFAULT_QUICK_SEARCH_SHORTCUT,
            DEFAULT_QUICK_CAPTURE_SHORTCUT
        )
        .is_ok());
        assert!(validate_shortcut_pair(
            "CmdOrControl+Shift+Space",
            "cmdorcontrol+shift+space"
        )
        .is_err());
        assert!(validate_shortcut_pair("NotAModifier+FooBarKey", "").is_err());
        assert!(validate_shortcut_pair("", "").is_ok());
    }

    #[test]
    fn tauri_conf_enables_frameless_window_and_disables_ole_drag_drop_interception() {
        let conf_raw = include_str!("../tauri.conf.json");
        let conf: serde_json::Value = serde_json::from_str(conf_raw).unwrap();
        let main_win = &conf["app"]["windows"][0];
        assert_eq!(main_win["decorations"], serde_json::Value::Bool(false));
        assert_eq!(main_win["shadow"], serde_json::Value::Bool(true));
        assert_eq!(main_win["dragDropEnabled"], serde_json::Value::Bool(false));

        let desktop_cap_raw = include_str!("../capabilities/desktop.json");
        let desktop_cap: serde_json::Value = serde_json::from_str(desktop_cap_raw).unwrap();
        let perms = desktop_cap["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|v| v.as_str())
            .collect::<Vec<_>>();
        for required in [
            "core:window:allow-start-dragging",
            "core:window:allow-minimize",
            "core:window:allow-maximize",
            "core:window:allow-unmaximize",
            "core:window:allow-toggle-maximize",
            "core:window:allow-close",
            "core:window:allow-is-maximized",
        ] {
            assert!(
                perms.contains(&required),
                "capabilities/desktop.json missing required frameless permission: {required}"
            );
        }
    }
}
