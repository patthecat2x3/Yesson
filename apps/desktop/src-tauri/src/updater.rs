use crate::DesktopState;
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::collections::HashMap;
use std::time::Duration;
use tauri::{AppHandle, State};

#[cfg(desktop)]
use crate::host_manager::HostManager;
#[cfg(desktop)]
use std::sync::Arc;
#[cfg(desktop)]
use tauri::{Emitter, Manager};
#[cfg(desktop)]
use tauri_plugin_updater::UpdaterExt;

pub const RELEASE_MANIFEST_URL: &str =
    "https://github.com/patthecat2x3/Yesson/releases/latest/download/release-manifest.json";
pub const LOCAL_ONLY_UPDATE_SUPPRESSED_REASON: &str =
    "Update checks are disabled in Settings (About & Updates).";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PlatformInfo {
    pub platform: String,
    pub version: String,
    pub can_auto_update: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseUpdateCheckResult {
    pub update_available: bool,
    pub current_version: String,
    pub latest_version: Option<String>,
    pub release_notes: Option<String>,
    pub download_url: Option<String>,
    pub sha256: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub disabled_reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressEvent {
    pub stage: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: Option<u8>,
    pub version: Option<String>,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReleasePlatformArtifact {
    url: Option<String>,
    download_url: Option<String>,
    sha256: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReleaseManifest {
    version: String,
    #[serde(alias = "release_notes")]
    release_notes: Option<String>,
    notes: Option<String>,
    #[serde(default)]
    platforms: HashMap<String, ReleasePlatformArtifact>,
    #[serde(alias = "download_url")]
    download_url: Option<String>,
    sha256: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SemVer {
    pub major: u64,
    pub minor: u64,
    pub patch: u64,
    pub pre: Vec<String>,
}

impl SemVer {
    pub fn parse(raw: &str) -> Result<Self, String> {
        let trimmed = raw.trim();
        let stripped = trimmed
            .strip_prefix('v')
            .or_else(|| trimmed.strip_prefix('V'))
            .unwrap_or(trimmed);

        // Strip optional +build metadata
        let without_build = stripped.split('+').next().unwrap_or("");
        if without_build.is_empty() {
            return Err(format!("Empty version string '{raw}'"));
        }

        let (core, pre_part) = match without_build.split_once('-') {
            Some((c, p)) => (c, Some(p)),
            None => (without_build, None),
        };

        let parts: Vec<&str> = core.split('.').collect();
        if parts.len() != 3 {
            return Err(format!(
                "Invalid SemVer '{raw}': expected major.minor.patch"
            ));
        }

        let major = parts[0]
            .parse::<u64>()
            .map_err(|_| format!("Invalid major version in '{raw}'"))?;
        let minor = parts[1]
            .parse::<u64>()
            .map_err(|_| format!("Invalid minor version in '{raw}'"))?;
        let patch = parts[2]
            .parse::<u64>()
            .map_err(|_| format!("Invalid patch version in '{raw}'"))?;

        let pre = match pre_part {
            Some(p) if !p.is_empty() => {
                let ids: Vec<String> = p.split('.').map(|s| s.to_string()).collect();
                if ids.iter().any(|s| s.is_empty()) {
                    return Err(format!("Invalid prerelease identifier in '{raw}'"));
                }
                ids
            }
            Some(_) => return Err(format!("Empty prerelease tag in '{raw}'")),
            None => Vec::new(),
        };

        Ok(Self {
            major,
            minor,
            patch,
            pre,
        })
    }
}

impl Ord for SemVer {
    fn cmp(&self, other: &Self) -> Ordering {
        (self.major, self.minor, self.patch)
            .cmp(&(other.major, other.minor, other.patch))
            .then_with(|| match (self.pre.is_empty(), other.pre.is_empty()) {
                (true, true) => Ordering::Equal,
                (true, false) => Ordering::Greater,
                (false, true) => Ordering::Less,
                (false, false) => {
                    for (a, b) in self.pre.iter().zip(other.pre.iter()) {
                        let ord = match (a.parse::<u64>(), b.parse::<u64>()) {
                            (Ok(na), Ok(nb)) => na.cmp(&nb),
                            (Ok(_), Err(_)) => Ordering::Less,
                            (Err(_), Ok(_)) => Ordering::Greater,
                            (Err(_), Err(_)) => a.cmp(b),
                        };
                        if ord != Ordering::Equal {
                            return ord;
                        }
                    }
                    self.pre.len().cmp(&other.pre.len())
                }
            })
    }
}

impl PartialOrd for SemVer {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

pub fn is_newer_version(current: &str, latest: &str) -> Result<bool, String> {
    let cur = SemVer::parse(current)?;
    let lat = SemVer::parse(latest)?;
    Ok(lat > cur)
}

pub fn current_platform_name() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        "windows"
    }
    #[cfg(target_os = "macos")]
    {
        "macos"
    }
    #[cfg(target_os = "android")]
    {
        "android"
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "android")))]
    {
        "linux"
    }
}

pub fn can_auto_update_current_platform() -> bool {
    cfg!(desktop)
}

pub fn is_safe_release_download_url(raw_url: &str) -> bool {
    let Ok(parsed) = url::Url::parse(raw_url.trim()) else {
        return false;
    };
    if parsed.scheme() != "https" {
        return false;
    }
    matches!(
        parsed.host_str(),
        Some("github.com" | "objects.githubusercontent.com" | "release-assets.githubusercontent.com")
    )
}

fn platform_lookup_keys(platform: &str) -> Vec<&'static str> {
    match platform {
        "windows" => vec!["windows-x86_64", "windows-x86_64-nsis", "windows"],
        "macos" => vec!["darwin-aarch64", "darwin-x86_64", "macos", "darwin"],
        "android" => vec!["android-aarch64", "android-universal", "android", "apk"],
        _ => vec!["linux-x86_64", "linux"],
    }
}

pub fn parse_release_manifest_for_platform(
    manifest_json: &str,
    current_version: &str,
    platform: &str,
) -> Result<ReleaseUpdateCheckResult, String> {
    let manifest: ReleaseManifest = serde_json::from_str(manifest_json)
        .map_err(|e| format!("Invalid release-manifest.json payload: {e}"))?;

    let normalized_latest = manifest
        .version
        .trim()
        .strip_prefix('v')
        .or_else(|| manifest.version.trim().strip_prefix('V'))
        .unwrap_or(manifest.version.trim())
        .to_string();

    let update_available = is_newer_version(current_version, &normalized_latest)?;

    let matched_artifact = platform_lookup_keys(platform)
        .into_iter()
        .find_map(|key| manifest.platforms.get(key));

    let raw_download_url = matched_artifact
        .and_then(|a| a.url.as_deref().or(a.download_url.as_deref()))
        .or(manifest.download_url.as_deref())
        .map(str::trim)
        .filter(|u| !u.is_empty());

    let download_url = match raw_download_url {
        Some(url) if is_safe_release_download_url(url) => Some(url.to_string()),
        Some(url) => {
            return Err(format!(
                "Refusing untrusted release download URL '{url}': only HTTPS GitHub Release assets are allowed"
            ));
        }
        None => None,
    };

    let sha256 = matched_artifact
        .and_then(|a| a.sha256.clone())
        .or(manifest.sha256)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let release_notes = manifest
        .release_notes
        .or(manifest.notes)
        .map(|s| s.trim().chars().take(4000).collect::<String>())
        .filter(|s| !s.is_empty());

    Ok(ReleaseUpdateCheckResult {
        update_available,
        current_version: current_version.trim().to_string(),
        latest_version: Some(normalized_latest),
        release_notes,
        download_url,
        sha256,
        disabled_reason: None,
    })
}

pub fn suppressed_local_only_result(current_version: &str) -> ReleaseUpdateCheckResult {
    ReleaseUpdateCheckResult {
        update_available: false,
        current_version: current_version.trim().to_string(),
        latest_version: None,
        release_notes: None,
        download_url: None,
        sha256: None,
        disabled_reason: Some(LOCAL_ONLY_UPDATE_SUPPRESSED_REASON.to_string()),
    }
}

pub async fn check_release_manifest_with_url(
    current_version: &str,
    platform: &str,
    local_only: bool,
    manifest_url: &str,
) -> Result<ReleaseUpdateCheckResult, String> {
    if local_only {
        return Ok(suppressed_local_only_result(current_version));
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .user_agent(format!("Yesson/{current_version}"))
        .build()
        .map_err(|e| format!("Failed to initialize update HTTP client: {e}"))?;

    let resp = client
        .get(manifest_url)
        .header(reqwest::header::ACCEPT, "application/json")
        .send()
        .await
        .map_err(|e| format!("Failed to reach release manifest: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!(
            "Release manifest request returned HTTP {}",
            resp.status().as_u16()
        ));
    }

    let body = resp
        .text()
        .await
        .map_err(|e| format!("Failed to read release manifest response: {e}"))?;

    parse_release_manifest_for_platform(&body, current_version, platform)
}

pub fn should_suppress_update_checks(
    auto_check_updates: bool,
    explicit_local_only: Option<bool>,
) -> bool {
    !auto_check_updates || explicit_local_only.unwrap_or(false)
}

fn is_local_only_effective(state: &State<'_, DesktopState>, explicit_local_only: Option<bool>) -> bool {
    let auto_check_updates = state
        .config
        .lock()
        .map(|cfg| cfg.auto_check_updates)
        .unwrap_or(true);
    should_suppress_update_checks(auto_check_updates, explicit_local_only)
}

#[tauri::command]
pub fn app_get_platform_info(app: AppHandle) -> PlatformInfo {
    PlatformInfo {
        platform: current_platform_name().to_string(),
        version: app.package_info().version.to_string(),
        can_auto_update: can_auto_update_current_platform(),
    }
}

#[tauri::command]
pub async fn app_check_release_update(
    app: AppHandle,
    state: State<'_, DesktopState>,
    local_only: Option<bool>,
) -> Result<ReleaseUpdateCheckResult, String> {
    let current_version = app.package_info().version.to_string();
    let suppress = is_local_only_effective(&state, local_only);
    check_release_manifest_with_url(
        &current_version,
        current_platform_name(),
        suppress,
        RELEASE_MANIFEST_URL,
    )
    .await
}

#[cfg(desktop)]
fn emit_update_progress(app: &AppHandle, event: UpdateProgressEvent) {
    let _ = app.emit("yesson://update-progress", event);
}

#[cfg(desktop)]
#[tauri::command]
pub async fn desktop_check_update(
    app: AppHandle,
    state: State<'_, DesktopState>,
    local_only: Option<bool>,
) -> Result<ReleaseUpdateCheckResult, String> {
    let current_version = app.package_info().version.to_string();
    if is_local_only_effective(&state, local_only) {
        return Ok(suppressed_local_only_result(&current_version));
    }

    match app.updater() {
        Ok(updater) => match updater.check().await {
            Ok(Some(update)) => Ok(ReleaseUpdateCheckResult {
                update_available: true,
                current_version: update.current_version,
                latest_version: Some(update.version),
                release_notes: update.body,
                download_url: Some(update.download_url.to_string()),
                sha256: None,
                disabled_reason: None,
            }),
            Ok(None) => Ok(ReleaseUpdateCheckResult {
                update_available: false,
                current_version: current_version.clone(),
                latest_version: Some(current_version),
                release_notes: None,
                download_url: None,
                sha256: None,
                disabled_reason: None,
            }),
            Err(err) => {
                // If Minisign pubkey is not configured yet (dev/unsigned build), fall back cleanly to read-only manifest check.
                let err_str = err.to_string();
                if err_str.to_lowercase().contains("pubkey") {
                    check_release_manifest_with_url(
                        &current_version,
                        current_platform_name(),
                        false,
                        RELEASE_MANIFEST_URL,
                    )
                    .await
                } else {
                    Err(format!("Failed to check for desktop updates: {err_str}"))
                }
            }
        },
        Err(err) => {
            let err_str = err.to_string();
            if err_str.to_lowercase().contains("pubkey") {
                check_release_manifest_with_url(
                    &current_version,
                    current_platform_name(),
                    false,
                    RELEASE_MANIFEST_URL,
                )
                .await
            } else {
                Err(format!("Desktop updater unavailable: {err_str}"))
            }
        }
    }
}

#[cfg(desktop)]
#[tauri::command]
pub async fn desktop_install_update(
    app: AppHandle,
    state: State<'_, DesktopState>,
    local_only: Option<bool>,
) -> Result<bool, String> {
    if is_local_only_effective(&state, local_only) {
        return Err(LOCAL_ONLY_UPDATE_SUPPRESSED_REASON.to_string());
    }

    emit_update_progress(
        &app,
        UpdateProgressEvent {
            stage: "checking".to_string(),
            downloaded_bytes: 0,
            total_bytes: None,
            percent: None,
            version: None,
            message: Some("Checking signed release manifest...".to_string()),
        },
    );

    let updater = app
        .updater()
        .map_err(|e| format!("Desktop updater unavailable: {e}"))?;

    let maybe_update = updater.check().await.map_err(|e| {
        let msg = format!("Update check failed: {e}");
        emit_update_progress(
            &app,
            UpdateProgressEvent {
                stage: "error".to_string(),
                downloaded_bytes: 0,
                total_bytes: None,
                percent: None,
                version: None,
                message: Some(msg.clone()),
            },
        );
        msg
    })?;

    let Some(update) = maybe_update else {
        emit_update_progress(
            &app,
            UpdateProgressEvent {
                stage: "up_to_date".to_string(),
                downloaded_bytes: 0,
                total_bytes: None,
                percent: Some(100),
                version: Some(app.package_info().version.to_string()),
                message: Some("Yesson is already up to date.".to_string()),
            },
        );
        return Ok(false);
    };

    let target_version = update.version.clone();
    let app_for_chunk = app.clone();
    let version_for_chunk = target_version.clone();
    let mut downloaded: u64 = 0;

    let app_for_finish = app.clone();
    let version_for_finish = target_version.clone();

    update
        .download_and_install(
            move |chunk_length, content_length| {
                downloaded = downloaded.saturating_add(chunk_length as u64);
                let percent = content_length.and_then(|total| {
                    if total == 0 {
                        None
                    } else {
                        Some(((downloaded.saturating_mul(100)) / total).min(100) as u8)
                    }
                });
                emit_update_progress(
                    &app_for_chunk,
                    UpdateProgressEvent {
                        stage: "downloading".to_string(),
                        downloaded_bytes: downloaded,
                        total_bytes: content_length,
                        percent,
                        version: Some(version_for_chunk.clone()),
                        message: None,
                    },
                );
            },
            move || {
                emit_update_progress(
                    &app_for_finish,
                    UpdateProgressEvent {
                        stage: "installing".to_string(),
                        downloaded_bytes: downloaded,
                        total_bytes: Some(downloaded),
                        percent: Some(100),
                        version: Some(version_for_finish),
                        message: Some("Installing verified update...".to_string()),
                    },
                );
            },
        )
        .await
        .map_err(|e| {
            let msg = format!("Failed to download or verify update: {e}");
            emit_update_progress(
                &app,
                UpdateProgressEvent {
                    stage: "error".to_string(),
                    downloaded_bytes: 0,
                    total_bytes: None,
                    percent: None,
                    version: Some(target_version.clone()),
                    message: Some(msg.clone()),
                },
            );
            msg
        })?;

    emit_update_progress(
        &app,
        UpdateProgressEvent {
            stage: "restarting".to_string(),
            downloaded_bytes: 0,
            total_bytes: None,
            percent: Some(100),
            version: Some(target_version),
            message: Some("Restarting Yesson...".to_string()),
        },
    );

    if let Some(hm) = app.try_state::<Arc<HostManager>>() {
        let _ = hm.stop();
    }

    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_comparison_handles_v_prefixes_prereleases_and_build_metadata() {
        assert!(is_newer_version("0.1.0", "2.1.0").unwrap());
        assert!(is_newer_version("v2.0.0", "v2.1.0").unwrap());
        assert!(is_newer_version("2.1.0", "2.1.1").unwrap());
        assert!(is_newer_version("2.1.0-rc.1", "2.1.0").unwrap());
        assert!(is_newer_version("2.1.0-beta.2", "2.1.0-beta.10").unwrap());
        assert!(!is_newer_version("2.1.0", "2.1.0").unwrap());
        assert!(!is_newer_version("2.1.0", "2.0.9").unwrap());
        assert!(!is_newer_version("2.1.0", "2.1.0-rc.1").unwrap());
        assert!(!is_newer_version("2.1.0+build.1", "2.1.0+build.2").unwrap());
        assert!(is_newer_version("invalid", "2.1.0").is_err());
        assert!(is_newer_version("2.1.0", "2.1").is_err());
    }

    #[test]
    fn parse_release_manifest_extracts_windows_and_android_artifacts() {
        let manifest = r#"{
            "version": "v2.1.0",
            "releaseNotes": "Cross-device sync improvements and 1-click updates.",
            "platforms": {
                "windows-x86_64": {
                    "url": "https://github.com/patthecat2x3/Yesson/releases/download/v2.1.0/Yesson_2.1.0_x64-setup.exe",
                    "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
                },
                "android-aarch64": {
                    "url": "https://github.com/patthecat2x3/Yesson/releases/download/v2.1.0/yesson-2.1.0-android.apk",
                    "sha256": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
                }
            }
        }"#;

        let win = parse_release_manifest_for_platform(manifest, "2.0.0", "windows").unwrap();
        assert!(win.update_available);
        assert_eq!(win.current_version, "2.0.0");
        assert_eq!(win.latest_version.as_deref(), Some("2.1.0"));
        assert_eq!(
            win.download_url.as_deref(),
            Some("https://github.com/patthecat2x3/Yesson/releases/download/v2.1.0/Yesson_2.1.0_x64-setup.exe")
        );
        assert_eq!(
            win.sha256.as_deref(),
            Some("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")
        );
        assert!(win.disabled_reason.is_none());

        let android = parse_release_manifest_for_platform(manifest, "2.0.0", "android").unwrap();
        assert!(android.update_available);
        assert_eq!(
            android.download_url.as_deref(),
            Some("https://github.com/patthecat2x3/Yesson/releases/download/v2.1.0/yesson-2.1.0-android.apk")
        );
        assert_eq!(
            android.sha256.as_deref(),
            Some("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb")
        );

        let up_to_date = parse_release_manifest_for_platform(manifest, "2.1.0", "android").unwrap();
        assert!(!up_to_date.update_available);
    }

    #[test]
    fn parse_release_manifest_rejects_untrusted_download_urls() {
        let malicious = r#"{
            "version": "2.2.0",
            "platforms": {
                "android": {
                    "url": "http://evil.example/yesson.apk",
                    "sha256": "1234"
                }
            }
        }"#;
        let err = parse_release_manifest_for_platform(malicious, "2.1.0", "android").unwrap_err();
        assert!(err.contains("untrusted release download URL"));
        assert!(!is_safe_release_download_url("javascript:alert(1)"));
        assert!(!is_safe_release_download_url("https://evil.example/file.apk"));
        assert!(is_safe_release_download_url(
            "https://github.com/patthecat2x3/Yesson/releases/download/v2.1.0/yesson.apk"
        ));
    }

    #[test]
    fn local_only_mode_suppresses_outbound_update_checks_without_network() {
        // Even with an unreachable URL, explicit suppress (local_only=true) must return immediately with zero network calls.
        let res = tauri::async_runtime::block_on(check_release_manifest_with_url(
            "2.1.0",
            "android",
            true,
            "http://127.0.0.1:1/must-not-be-called.json",
        ))
        .unwrap();
        assert!(!res.update_available);
        assert_eq!(res.current_version, "2.1.0");
        assert!(res.latest_version.is_none());
        assert!(res.download_url.is_none());
        assert_eq!(
            res.disabled_reason.as_deref(),
            Some(LOCAL_ONLY_UPDATE_SUPPRESSED_REASON)
        );
    }

    #[test]
    fn option_a_update_policy_allows_local_only_by_default_and_respects_opt_out() {
        // Option A: Local-only allows updates when auto_check_updates=true (default)
        assert!(!should_suppress_update_checks(true, None));
        assert!(!should_suppress_update_checks(true, Some(false)));
        // Opt-out in Settings ALWAYS suppresses update checks (even when connected to a LAN server with local_only=false)
        assert!(should_suppress_update_checks(false, None));
        assert!(should_suppress_update_checks(false, Some(false)));
        // Explicit caller suppression override still honored
        assert!(should_suppress_update_checks(true, Some(true)));
        assert!(should_suppress_update_checks(false, Some(true)));
    }
}
