//! Yesson Tauri Local-Host Lifecycle Controller (`ADR-0009` / `MS-16` / `P-M16-02`).
//!
//! Runs strictly inside the Tauri desktop Rust process over local IPC so that
//! host lifecycle management, port allocation, data-directory configuration,
//! crash recovery, structured log streaming, and Local-Only (`127.0.0.1`) vs.
//! LAN (`0.0.0.0`) bind switching remain 100% operational in **bootstrap mode**
//! even when `yesson-server` and PostgreSQL are stopped or crashed.

use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::io::{BufRead, BufReader};
use std::net::{IpAddr, Ipv4Addr, TcpListener, UdpSocket};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub const DEFAULT_SERVER_PORT: u16 = 3001;
pub const DEFAULT_HOCUSPOCUS_PORT: u16 = 1234;
pub const DEFAULT_POSTGRES_PORT: u16 = 54329;
pub const DEFAULT_MAX_LOG_ENTRIES: usize = 1000;
pub const DEFAULT_MAX_RESTART_ATTEMPTS: u32 = 5;
pub const DEFAULT_CRASH_WINDOW_SECS: u64 = 300;
pub const DEFAULT_BASE_BACKOFF_MS: u64 = 500;
pub const DEFAULT_MAX_BACKOFF_MS: u64 = 15_000;
pub const DEFAULT_POLL_INTERVAL_MS: u64 = 250;

const SUPPORTED_LAN_TLS_PATHS: &[&str] = &[
    "caddy_local_ca",
    "custom_tls_cert",
    "tailscale_wireguard",
];

const CLOUD_SYNC_DIR_MARKERS: &[&str] = &[
    "onedrive",
    "google drive",
    "googledrive",
    "my drive",
    "dropbox",
    "iclouddrive",
    "icloud drive",
    "nextcloud",
    "syncthing",
    "box sync",
];

// ---------------------------------------------------------------------------
// Public Serializable Data Contracts
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum HostLifecycleState {
    Bootstrap,
    Stopped,
    Starting,
    Running,
    Degraded,
    Stopping,
    Crashed,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum BindMode {
    LocalOnly,
    Lan,
}

impl BindMode {
    pub fn bind_host(self) -> &'static str {
        match self {
            BindMode::LocalOnly => "127.0.0.1",
            BindMode::Lan => "0.0.0.0",
        }
    }

    pub fn bind_ipv4(self) -> Ipv4Addr {
        match self {
            BindMode::LocalOnly => Ipv4Addr::LOCALHOST,
            BindMode::Lan => Ipv4Addr::UNSPECIFIED,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum LanTlsMode {
    None,
    CaddyLocalCa,
    CustomTlsCert,
    TailscaleWireguard,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum LanHttpsStatus {
    HttpsVerified,
    LoopbackSecureOrigin,
    InsecureLanHttp,
    Unconfigured,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum HostLogLevel {
    Debug,
    Info,
    Warn,
    Error,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum HostLogComponent {
    Supervisor,
    Postgres,
    Server,
    Bootstrap,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HostLogEntry {
    pub seq: u64,
    pub timestamp_ms: u64,
    pub level: HostLogLevel,
    pub component: HostLogComponent,
    pub message: String,
    pub redacted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HostPortAllocation {
    pub server_port: u16,
    pub hocuspocus_port: u16,
    pub postgres_port: u16,
    pub reallocated: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CrashRecoveryPolicy {
    pub enabled: bool,
    pub max_restart_attempts: u32,
    pub crash_window_secs: u64,
    pub base_backoff_ms: u64,
    pub max_backoff_ms: u64,
    pub poll_interval_ms: u64,
}

impl Default for CrashRecoveryPolicy {
    fn default() -> Self {
        Self {
            enabled: true,
            max_restart_attempts: DEFAULT_MAX_RESTART_ATTEMPTS,
            crash_window_secs: DEFAULT_CRASH_WINDOW_SECS,
            base_backoff_ms: DEFAULT_BASE_BACKOFF_MS,
            max_backoff_ms: DEFAULT_MAX_BACKOFF_MS,
            poll_interval_ms: DEFAULT_POLL_INTERVAL_MS,
        }
    }
}

/// Trusted runtime binaries resolved exclusively from the app bundle or allowlisted
/// OS install directories. Never deserialized from WebView IPC or user-editable config.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TrustedRuntimeBinaries {
    pub postgres_bin: Option<PathBuf>,
    pub postgres_args: Vec<String>,
    pub pg_ctl_bin: Option<PathBuf>,
    pub initdb_bin: Option<PathBuf>,
    pub server_bin: Option<PathBuf>,
    pub server_args: Vec<String>,
    pub web_dist_dir: Option<PathBuf>,
    pub working_dir: Option<PathBuf>,
}

const FORBIDDEN_IPC_BINARY_KEYS: &[&str] = &[
    "binaries",
    "serverBin",
    "server_bin",
    "serverArgs",
    "server_args",
    "postgresBin",
    "postgres_bin",
    "postgresArgs",
    "postgres_args",
    "pgCtlBin",
    "pg_ctl_bin",
    "initdbBin",
    "initdb_bin",
    "webDistDir",
    "web_dist_dir",
    "workingDir",
    "working_dir",
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HostConfig {
    pub data_dir: String,
    pub bind_mode: BindMode,
    pub require_auth: bool,
    pub security_preset: String,
    pub preferred_server_port: u16,
    pub preferred_hocuspocus_port: u16,
    pub preferred_postgres_port: u16,
    pub lan_tls_mode: LanTlsMode,
    pub public_https_url: Option<String>,
    pub usercontent_origin: Option<String>,
    pub custom_tls_cert_path: Option<String>,
    pub custom_tls_key_path: Option<String>,
    pub auto_start_on_launch: bool,
    pub crash_recovery: CrashRecoveryPolicy,
}

impl HostConfig {
    pub fn default_for_data_dir(data_dir: impl Into<String>) -> Self {
        Self {
            data_dir: data_dir.into(),
            bind_mode: BindMode::LocalOnly,
            require_auth: true,
            security_preset: "local_only".to_string(),
            preferred_server_port: DEFAULT_SERVER_PORT,
            preferred_hocuspocus_port: DEFAULT_HOCUSPOCUS_PORT,
            preferred_postgres_port: DEFAULT_POSTGRES_PORT,
            lan_tls_mode: LanTlsMode::None,
            public_https_url: None,
            usercontent_origin: None,
            custom_tls_cert_path: None,
            custom_tls_key_path: None,
            auto_start_on_launch: false,
            crash_recovery: CrashRecoveryPolicy::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ManagedProcessStatus {
    pub name: String,
    pub running: bool,
    pub pid: Option<u32>,
    pub restart_count: u32,
    pub last_exit_code: Option<i32>,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LanStatusSummary {
    pub bind_mode: BindMode,
    pub bind_host: String,
    pub require_auth: bool,
    pub lan_tls_mode: LanTlsMode,
    pub https_status: LanHttpsStatus,
    pub pwa_and_webauthn_ready: bool,
    pub primary_url: String,
    pub lan_ipv4_addresses: Vec<String>,
    pub lan_urls: Vec<String>,
    pub supported_lan_tls_paths: Vec<String>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DataDirValidationResult {
    pub valid: bool,
    pub normalized_path: String,
    pub exists: bool,
    pub writable: bool,
    pub is_network_share: bool,
    pub is_cloud_sync_folder: bool,
    pub warnings: Vec<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DataDirPickResult {
    pub selected_path: Option<String>,
    pub cancelled: bool,
    pub validation: Option<DataDirValidationResult>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HostStatusSnapshot {
    pub state: HostLifecycleState,
    pub bootstrap_mode: bool,
    pub bind_mode: BindMode,
    pub bind_host: String,
    pub data_dir: String,
    pub require_auth: bool,
    pub security_preset: String,
    pub ports: HostPortAllocation,
    pub postgres: ManagedProcessStatus,
    pub server: ManagedProcessStatus,
    pub lan_status: LanStatusSummary,
    pub total_restarts: u32,
    pub last_crash_reason: Option<String>,
    pub log_count: usize,
    pub latest_log_seq: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalDbInfo {
    pub running: bool,
    pub state: HostLifecycleState,
    pub bind_mode: BindMode,
    pub postgres_host: String,
    pub postgres_port: u16,
    pub database_name: String,
    pub postgres_user: String,
    pub server_url: String,
    pub data_dir: String,
    pub postgres_data_dir: String,
    pub postgres_binary_found: bool,
    pub server_binary_found: bool,
    pub pgvector_bundled: bool,
    pub runtime_staged: bool,
    pub mcp_stdio_config_json: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SwitchBindModeRequest {
    pub bind_mode: BindMode,
    pub require_auth: Option<bool>,
    pub lan_tls_mode: Option<LanTlsMode>,
    pub public_https_url: Option<String>,
    pub custom_tls_cert_path: Option<String>,
    pub custom_tls_key_path: Option<String>,
    pub restart_if_running: Option<bool>,
}

// ---------------------------------------------------------------------------
// Event Sinks & Internal State
// ---------------------------------------------------------------------------

pub type LogEventSink = Arc<dyn Fn(&HostLogEntry) + Send + Sync>;
pub type StatusEventSink = Arc<dyn Fn(&HostStatusSnapshot) + Send + Sync>;

struct ManagedProcessSlot {
    name: &'static str,
    child: Option<Child>,
    pid: Option<u32>,
    restart_count: u32,
    last_exit_code: Option<i32>,
    last_error: Option<String>,
    crash_times: VecDeque<Instant>,
}

impl ManagedProcessSlot {
    fn new(name: &'static str) -> Self {
        Self {
            name,
            child: None,
            pid: None,
            restart_count: 0,
            last_exit_code: None,
            last_error: None,
            crash_times: VecDeque::new(),
        }
    }

    fn status(&self) -> ManagedProcessStatus {
        ManagedProcessStatus {
            name: self.name.to_string(),
            running: self.child.is_some(),
            pid: self.pid,
            restart_count: self.restart_count,
            last_exit_code: self.last_exit_code,
            last_error: self.last_error.clone(),
        }
    }
}

struct HostLogBuffer {
    entries: VecDeque<HostLogEntry>,
    max_entries: usize,
}

impl HostLogBuffer {
    fn new(max_entries: usize) -> Self {
        Self {
            entries: VecDeque::with_capacity(max_entries.min(256)),
            max_entries: max_entries.max(16),
        }
    }

    fn push(&mut self, entry: HostLogEntry) {
        if self.entries.len() >= self.max_entries {
            self.entries.pop_front();
        }
        self.entries.push_back(entry);
    }

    fn query(
        &self,
        since_seq: Option<u64>,
        limit: Option<usize>,
        component: Option<HostLogComponent>,
    ) -> Vec<HostLogEntry> {
        let min_seq = since_seq.unwrap_or(0);
        let max_items = limit.unwrap_or(200).min(self.max_entries);
        let filtered: Vec<HostLogEntry> = self
            .entries
            .iter()
            .filter(|e| e.seq > min_seq)
            .filter(|e| component.map(|c| e.component == c).unwrap_or(true))
            .cloned()
            .collect();
        if filtered.len() > max_items {
            filtered[filtered.len() - max_items..].to_vec()
        } else {
            filtered
        }
    }
}

struct HostManagerInner {
    config: HostConfig,
    trusted_binaries: TrustedRuntimeBinaries,
    config_file_path: Option<PathBuf>,
    state: HostLifecycleState,
    desired_running: bool,
    ports: HostPortAllocation,
    postgres: ManagedProcessSlot,
    server: ManagedProcessSlot,
    last_crash_reason: Option<String>,
    logs: HostLogBuffer,
    log_sink: Option<LogEventSink>,
    status_sink: Option<StatusEventSink>,
}

pub struct HostManager {
    inner: Arc<Mutex<HostManagerInner>>,
    log_seq: Arc<AtomicU64>,
    supervisor_stop: Arc<AtomicBool>,
    supervisor_thread: Mutex<Option<thread::JoinHandle<()>>>,
}

// ---------------------------------------------------------------------------
// Pure Helpers: Port Allocation, Data-Dir Validation, MS-14 Guard, Redaction
// ---------------------------------------------------------------------------

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Generates a 64-character hex secret (256 bits / 32 bytes) directly from the OS CSPRNG
/// via `getrandom` (never SipHash / `RandomState`).
pub fn try_generate_high_entropy_secret() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::getrandom(&mut bytes)
        .map_err(|e| format!("OS CSPRNG (getrandom) failed: {e}"))?;
    let mut out = String::with_capacity(64);
    for byte in bytes {
        out.push_str(&format!("{byte:02x}"));
    }
    Ok(out)
}

/// Validates that `candidate` is an existing regular file whose filename matches
/// `allowed_filenames` and whose canonicalized path resides strictly inside one of
/// `allowlisted_dirs` (preventing arbitrary binary execution and symlink escapes).
pub fn validate_trusted_binary_path(
    candidate: &Path,
    allowlisted_dirs: &[PathBuf],
    allowed_filenames: &[&str],
) -> Result<PathBuf, String> {
    if !candidate.is_absolute() {
        return Err(format!(
            "Trusted binary path '{}' must be absolute",
            candidate.display()
        ));
    }
    let canonical = fs::canonicalize(candidate).map_err(|e| {
        format!(
            "Failed to canonicalize binary path '{}': {e}",
            candidate.display()
        )
    })?;
    if !canonical.is_file() {
        return Err(format!(
            "Trusted binary path '{}' is not a regular file",
            canonical.display()
        ));
    }
    let file_name = canonical
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| format!("Invalid binary filename '{}'", canonical.display()))?;
    let name_allowed = allowed_filenames
        .iter()
        .any(|allowed| file_name.eq_ignore_ascii_case(allowed));
    if !name_allowed {
        return Err(format!(
            "Binary filename '{file_name}' is not in the allowlist ({allowed_filenames:?})"
        ));
    }

    let in_allowlisted_dir = allowlisted_dirs.iter().any(|dir| {
        fs::canonicalize(dir)
            .map(|canon_dir| canonical.starts_with(&canon_dir))
            .unwrap_or(false)
    });
    if !in_allowlisted_dir {
        return Err(format!(
            "Binary '{}' is outside all allowlisted trusted installation directories",
            canonical.display()
        ));
    }

    Ok(canonical)
}

fn build_local_host_resource_roots(
    exe_dir: Option<&Path>,
    resource_dir: Option<&Path>,
) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    for base in [resource_dir, exe_dir].into_iter().flatten() {
        roots.push(base.join("resources").join("local-host"));
        roots.push(base.join("local-host"));
    }
    roots
}

fn build_trusted_binary_search_dirs(
    exe_dir: Option<&Path>,
    resource_dir: Option<&Path>,
) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    // Highest priority: bundled/staged offline local-host runtime inside app resources
    for local_host_root in build_local_host_resource_roots(exe_dir, resource_dir) {
        dirs.push(local_host_root.join("postgres").join("bin"));
        dirs.push(local_host_root.join("server"));
        dirs.push(local_host_root.join("node"));
    }
    for base in [exe_dir, resource_dir].into_iter().flatten() {
        dirs.push(base.to_path_buf());
        dirs.push(base.join("binaries"));
        dirs.push(base.join("sidecars"));
        dirs.push(base.join("postgres").join("bin"));
        dirs.push(base.join("server"));
    }

    #[cfg(target_os = "windows")]
    {
        dirs.push(PathBuf::from(r"C:\Program Files\PostgreSQL\17\bin"));
        dirs.push(PathBuf::from(r"C:\Program Files\PostgreSQL\16\bin"));
        dirs.push(PathBuf::from(r"C:\Program Files\Yesson\bin"));
    }
    #[cfg(target_os = "macos")]
    {
        dirs.push(PathBuf::from("/Applications/Yesson.app/Contents/MacOS"));
        dirs.push(PathBuf::from(
            "/Applications/Yesson.app/Contents/Resources/binaries",
        ));
        dirs.push(PathBuf::from("/opt/homebrew/opt/postgresql@17/bin"));
        dirs.push(PathBuf::from("/usr/local/opt/postgresql@17/bin"));
        dirs.push(PathBuf::from("/Library/PostgreSQL/17/bin"));
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        dirs.push(PathBuf::from("/usr/lib/postgresql/17/bin"));
        dirs.push(PathBuf::from("/usr/lib/postgresql/16/bin"));
        dirs.push(PathBuf::from("/opt/yesson/bin"));
        dirs.push(PathBuf::from("/usr/local/bin"));
        dirs.push(PathBuf::from("/usr/bin"));
    }

    dirs
}

fn find_allowlisted_binary(
    allowlisted_dirs: &[PathBuf],
    allowed_filenames: &[&str],
) -> Option<PathBuf> {
    for dir in allowlisted_dirs {
        for name in allowed_filenames {
            let candidate = dir.join(name);
            if candidate.is_file() {
                if let Ok(verified) =
                    validate_trusted_binary_path(&candidate, allowlisted_dirs, allowed_filenames)
                {
                    return Some(verified);
                }
            }
        }
    }
    None
}

/// Checks whether the resolved PostgreSQL installation ships the `pgvector` extension
/// (`../share/extension/vector.control` relative to `postgres`'s `bin/` directory).
pub fn is_pgvector_bundled_for_postgres(postgres_bin: Option<&Path>) -> bool {
    let Some(bin) = postgres_bin else {
        return false;
    };
    let Some(pg_root) = bin.parent().and_then(|p| p.parent()) else {
        return false;
    };
    pg_root
        .join("share")
        .join("extension")
        .join("vector.control")
        .is_file()
}

/// Resolves managed PostgreSQL and `yesson-server` binaries exclusively from the
/// signed/installed app bundle (`resources/local-host/` first) and allowlisted OS install directories.
pub fn resolve_trusted_binaries(
    exe_dir: Option<&Path>,
    resource_dir: Option<&Path>,
) -> TrustedRuntimeBinaries {
    let search_dirs = build_trusted_binary_search_dirs(exe_dir, resource_dir);
    let local_host_roots = build_local_host_resource_roots(exe_dir, resource_dir);

    #[cfg(target_os = "windows")]
    let (pg_names, pg_ctl_names, initdb_names, server_names, node_names): (
        &[&str],
        &[&str],
        &[&str],
        &[&str],
        &[&str],
    ) = (
        &["postgres.exe"],
        &["pg_ctl.exe"],
        &["initdb.exe"],
        &["yesson-server.exe"],
        &["node.exe"],
    );
    #[cfg(not(target_os = "windows"))]
    let (pg_names, pg_ctl_names, initdb_names, server_names, node_names): (
        &[&str],
        &[&str],
        &[&str],
        &[&str],
        &[&str],
    ) = (
        &["postgres"],
        &["pg_ctl"],
        &["initdb"],
        &["yesson-server"],
        &["node"],
    );

    let postgres_bin = find_allowlisted_binary(&search_dirs, pg_names);
    let pg_ctl_bin = find_allowlisted_binary(&search_dirs, pg_ctl_names);
    let initdb_bin = find_allowlisted_binary(&search_dirs, initdb_names);
    let mut server_bin = find_allowlisted_binary(&search_dirs, server_names);
    let mut server_args: Vec<String> = Vec::new();
    let mut working_dir = server_bin
        .as_ref()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()));

    // Fallback: staged portable `local-host/node/node(.exe)` + `local-host/server/dist/index.js`
    // strictly inside the trusted app bundle's `local-host` directories.
    if server_bin.is_none() {
        let local_node_dirs: Vec<PathBuf> = local_host_roots
            .iter()
            .map(|r| r.join("node"))
            .collect();
        let local_server_dist_dirs: Vec<PathBuf> = local_host_roots
            .iter()
            .map(|r| r.join("server").join("dist"))
            .collect();
        if let (Some(node_bin), Some(entry_js)) = (
            find_allowlisted_binary(&local_node_dirs, node_names),
            find_allowlisted_binary(&local_server_dist_dirs, &["index.js"]),
        ) {
            working_dir = entry_js
                .parent()
                .and_then(|p| p.parent())
                .map(|p| p.to_path_buf());
            server_args.push(entry_js.to_string_lossy().to_string());
            server_bin = Some(node_bin);
        }
    }

    let mut web_dist_candidates: Vec<PathBuf> = local_host_roots
        .iter()
        .map(|r| r.join("web-dist"))
        .collect();
    for base in [resource_dir, exe_dir].into_iter().flatten() {
        web_dist_candidates.push(base.join("web-dist"));
    }
    let web_dist_dir = web_dist_candidates
        .into_iter()
        .find(|d| d.is_dir())
        .and_then(|d| fs::canonicalize(d).ok());

    TrustedRuntimeBinaries {
        postgres_bin,
        postgres_args: Vec::new(),
        pg_ctl_bin,
        initdb_bin,
        server_bin,
        server_args,
        web_dist_dir,
        working_dir,
    }
}

/// Redacts ALL occurrences of credentials, bearer tokens, sensitive KEY=VALUE pairs,
/// and embedded database/cache URI passwords from log lines using global regex replacement.
pub fn redact_log_message(raw: &str) -> (String, bool) {
    static BEARER_RE: OnceLock<Regex> = OnceLock::new();
    static KV_SECRET_RE: OnceLock<Regex> = OnceLock::new();
    static URI_PASS_RE: OnceLock<Regex> = OnceLock::new();

    let bearer_re = BEARER_RE
        .get_or_init(|| Regex::new(r#"(?i)\b(bearer\s+)([^\s"',;]+)"#).expect("valid bearer regex"));
    let kv_re = KV_SECRET_RE.get_or_init(|| {
        Regex::new(
            r#"(?i)\b(AUTH_SECRET|HOST_ADMIN_TOKEN|POSTGRES_PASSWORD|PGPASSWORD|BLOB_STORE_S3_SECRET_ACCESS_KEY|ENCRYPTION_KEYS|SECRET_ACCESS_KEY|CRYPT_PASSWORD)(=)([^\s"',;]+)"#,
        )
        .expect("valid kv secret regex")
    });
    let uri_re = URI_PASS_RE.get_or_init(|| {
        Regex::new(r#"(?i)((?:postgres|postgresql|redis|rediss|valkey)://[^:/@\s]+:)([^@\s]+)(@)"#)
            .expect("valid uri password regex")
    });

    let step1 = bearer_re.replace_all(raw, "${1}[REDACTED]");
    let step2 = kv_re.replace_all(&step1, "${1}${2}[REDACTED]");
    let step3 = uri_re.replace_all(&step2, "${1}[REDACTED]${3}");

    let out = step3.into_owned();
    let redacted = out != raw;
    (out, redacted)
}

/// Attempts to allocate `preferred_port` on `bind_ip` (if non-zero and not already reserved);
/// otherwise asks the OS for an unused ephemeral port via `TcpListener::bind((bind_ip, 0))`.
pub fn allocate_available_port(
    bind_ip: Ipv4Addr,
    preferred_port: u16,
    reserved: &HashSet<u16>,
) -> Result<(u16, bool), String> {
    if preferred_port > 0 && !reserved.contains(&preferred_port) {
        if TcpListener::bind((bind_ip, preferred_port)).is_ok() {
            return Ok((preferred_port, false));
        }
    }

    for _ in 0..32 {
        let listener = TcpListener::bind((bind_ip, 0))
            .map_err(|e| format!("Failed to auto-allocate port on {bind_ip}: {e}"))?;
        let port = listener
            .local_addr()
            .map_err(|e| format!("Failed to read allocated port on {bind_ip}: {e}"))?
            .port();
        drop(listener);
        if port > 0 && !reserved.contains(&port) {
            return Ok((port, port != preferred_port));
        }
    }

    Err(format!(
        "Unable to find a distinct free port on {bind_ip} after 32 attempts"
    ))
}

/// Allocates mutually distinct `(server_port, hocuspocus_port, postgres_port)`.
/// PostgreSQL is always bound strictly to `127.0.0.1` regardless of `bind_mode`.
pub fn allocate_host_ports(
    bind_mode: BindMode,
    preferred_server: u16,
    preferred_hocuspocus: u16,
    preferred_postgres: u16,
) -> Result<HostPortAllocation, String> {
    let mut reserved = HashSet::new();
    let mut reallocated = Vec::new();
    let app_ip = bind_mode.bind_ipv4();

    let (server_port, server_moved) = allocate_available_port(app_ip, preferred_server, &reserved)?;
    reserved.insert(server_port);
    if server_moved {
        reallocated.push(format!("server:{preferred_server}->{server_port}"));
    }

    let (hocuspocus_port, hp_moved) =
        allocate_available_port(app_ip, preferred_hocuspocus, &reserved)?;
    reserved.insert(hocuspocus_port);
    if hp_moved {
        reallocated.push(format!("hocuspocus:{preferred_hocuspocus}->{hocuspocus_port}"));
    }

    // PostgreSQL sidecar is ALWAYS bound strictly to loopback 127.0.0.1
    let (postgres_port, pg_moved) =
        allocate_available_port(Ipv4Addr::LOCALHOST, preferred_postgres, &reserved)?;
    reserved.insert(postgres_port);
    if pg_moved {
        reallocated.push(format!("postgres:{preferred_postgres}->{postgres_port}"));
    }

    Ok(HostPortAllocation {
        server_port,
        hocuspocus_port,
        postgres_port,
        reallocated,
    })
}

/// Detects the host's primary non-loopback LAN IPv4 address using an OS routing
/// table lookup (`UdpSocket::connect`, sends zero network packets).
pub fn detect_lan_ipv4_addresses() -> Vec<String> {
    let mut out = Vec::new();
    for probe in ["192.0.2.1:80", "8.8.8.8:80"] {
        if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
            if sock.connect(probe).is_ok() {
                if let Ok(local_addr) = sock.local_addr() {
                    if let IpAddr::V4(v4) = local_addr.ip() {
                        if !v4.is_loopback() && !v4.is_unspecified() && !v4.is_link_local() {
                            let s = v4.to_string();
                            if !out.contains(&s) {
                                out.push(s);
                            }
                        }
                    }
                }
            }
        }
    }
    out
}

/// Validates a host data directory before PostgreSQL or BlobStore uses it.
/// Enforces `Storage_and_Deployment.md`: rejects UNC/SMB network shares and flags/rejects
/// cloud-sync folders (OneDrive, Google Drive, Dropbox, iCloud, etc.).
pub fn validate_data_dir(raw_path: &str) -> DataDirValidationResult {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return DataDirValidationResult {
            valid: false,
            normalized_path: String::new(),
            exists: false,
            writable: false,
            is_network_share: false,
            is_cloud_sync_folder: false,
            warnings: Vec::new(),
            error: Some("Data directory path cannot be empty".to_string()),
        };
    }

    let is_network_share = trimmed.starts_with(r"\\") || trimmed.starts_with("//");
    if is_network_share {
        return DataDirValidationResult {
            valid: false,
            normalized_path: trimmed.to_string(),
            exists: false,
            writable: false,
            is_network_share: true,
            is_cloud_sync_folder: false,
            warnings: vec![
                "SMB/UNC network shares cannot safely host a live PostgreSQL data directory."
                    .to_string(),
            ],
            error: Some(
                "Network shares (SMB/UNC/NFS) are forbidden for live PostgreSQL data directories due to corruption risk."
                    .to_string(),
            ),
        };
    }

    let lower = trimmed.to_ascii_lowercase();
    let is_cloud_sync_folder = CLOUD_SYNC_DIR_MARKERS
        .iter()
        .any(|marker| lower.contains(marker));

    if is_cloud_sync_folder {
        return DataDirValidationResult {
            valid: false,
            normalized_path: trimmed.to_string(),
            exists: Path::new(trimmed).exists(),
            writable: false,
            is_network_share: false,
            is_cloud_sync_folder: true,
            warnings: vec![
                "Cloud-sync folders (OneDrive, Google Drive, Dropbox, iCloud) corrupt live PostgreSQL data directories."
                    .to_string(),
            ],
            error: Some(
                "Choose a local disk folder outside cloud-sync directories (OneDrive, Google Drive, Dropbox, iCloud) for PostgreSQL safety."
                    .to_string(),
            ),
        };
    }

    let path = PathBuf::from(trimmed);
    let existed_before = path.exists();
    if existed_before && !path.is_dir() {
        return DataDirValidationResult {
            valid: false,
            normalized_path: trimmed.to_string(),
            exists: true,
            writable: false,
            is_network_share: false,
            is_cloud_sync_folder: false,
            warnings: Vec::new(),
            error: Some(format!("Path '{trimmed}' exists but is not a directory")),
        };
    }

    if let Err(err) = fs::create_dir_all(&path) {
        return DataDirValidationResult {
            valid: false,
            normalized_path: trimmed.to_string(),
            exists: existed_before,
            writable: false,
            is_network_share: false,
            is_cloud_sync_folder: false,
            warnings: Vec::new(),
            error: Some(format!("Failed to create data directory '{trimmed}': {err}")),
        };
    }

    let probe_path = path.join(format!(".yesson-write-probe-{}", std::process::id()));
    let writable = match fs::write(&probe_path, b"ok") {
        Ok(()) => {
            let _ = fs::remove_file(&probe_path);
            true
        }
        Err(_) => false,
    };

    let normalized = fs::canonicalize(&path)
        .unwrap_or(path)
        .to_string_lossy()
        .to_string();

    if !writable {
        return DataDirValidationResult {
            valid: false,
            normalized_path: normalized,
            exists: true,
            writable: false,
            is_network_share: false,
            is_cloud_sync_folder: false,
            warnings: Vec::new(),
            error: Some("Selected data directory is not writable".to_string()),
        };
    }

    DataDirValidationResult {
        valid: true,
        normalized_path: normalized,
        exists: true,
        writable: true,
        is_network_share: false,
        is_cloud_sync_folder: false,
        warnings: Vec::new(),
        error: None,
    }
}

/// Validates `MS-14` security invariants for the host bind mode & auth configuration.
pub fn validate_host_config(config: &HostConfig) -> Result<(), String> {
    let dir_check = validate_data_dir(&config.data_dir);
    if !dir_check.valid {
        return Err(dir_check
            .error
            .unwrap_or_else(|| "Invalid data directory".to_string()));
    }

    match config.bind_mode {
        BindMode::Lan => {
            // Hard MS-14 invariant: exposing Yesson on LAN (0.0.0.0) ALWAYS requires authentication.
            if !config.require_auth {
                return Err(
                    "MS-14 security invariant: LAN bind (0.0.0.0) requires authentication enabled (require_auth = true)."
                        .to_string(),
                );
            }
            if config.security_preset.eq_ignore_ascii_case("local_only") {
                return Err(
                    "MS-14 security invariant: LAN bind (0.0.0.0) is incompatible with security_preset = 'local_only'. Select 'low', 'medium', 'high', or 'extreme'."
                        .to_string(),
                );
            }
        }
        BindMode::LocalOnly => {}
    }

    if let Some(ref url_str) = config.public_https_url {
        let trimmed = url_str.trim();
        if !trimmed.is_empty() {
            let parsed = url::Url::parse(trimmed)
                .map_err(|_| format!("Invalid public_https_url '{trimmed}'"))?;
            if parsed.scheme() != "https" && parsed.scheme() != "http" {
                return Err(format!(
                    "public_https_url must use https:// or http:// (got '{}')",
                    parsed.scheme()
                ));
            }
        }
    }

    if config.lan_tls_mode == LanTlsMode::CustomTlsCert {
        for (label, maybe_path) in [
            ("custom_tls_cert_path", config.custom_tls_cert_path.as_deref()),
            ("custom_tls_key_path", config.custom_tls_key_path.as_deref()),
        ] {
            if let Some(raw) = maybe_path.map(str::trim).filter(|s| !s.is_empty()) {
                let p = Path::new(raw);
                if p.components()
                    .any(|c| matches!(c, std::path::Component::ParentDir))
                {
                    return Err(format!(
                        "{label} must not contain parent-directory traversal ('..')"
                    ));
                }
            }
        }
    }

    Ok(())
}

/// Evaluates bind posture and HTTPS-on-LAN readiness (`ADR-0009` + `MS-14`).
pub fn evaluate_lan_status(
    config: &HostConfig,
    server_port: u16,
    detected_lan_ips: Vec<String>,
) -> LanStatusSummary {
    let bind_host = config.bind_mode.bind_host().to_string();
    let supported_lan_tls_paths = SUPPORTED_LAN_TLS_PATHS
        .iter()
        .map(|s| (*s).to_string())
        .collect();
    let mut warnings = Vec::new();

    if config.bind_mode == BindMode::LocalOnly {
        let primary_url = format!("http://127.0.0.1:{server_port}");
        return LanStatusSummary {
            bind_mode: BindMode::LocalOnly,
            bind_host,
            require_auth: config.require_auth,
            lan_tls_mode: config.lan_tls_mode,
            https_status: LanHttpsStatus::LoopbackSecureOrigin,
            pwa_and_webauthn_ready: true,
            primary_url,
            lan_ipv4_addresses: detected_lan_ips,
            lan_urls: Vec::new(),
            supported_lan_tls_paths,
            warnings,
        };
    }

    if !config.require_auth {
        warnings.push(
            "MS-14 VIOLATION: LAN bind requires authentication enabled (require_auth = true)."
                .to_string(),
        );
    }

    let trimmed_https_url = config
        .public_https_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let custom_cert_ready = config.lan_tls_mode == LanTlsMode::CustomTlsCert
        && config
            .custom_tls_cert_path
            .as_deref()
            .map(|p| !p.trim().is_empty() && Path::new(p.trim()).is_file())
            .unwrap_or(false)
        && config
            .custom_tls_key_path
            .as_deref()
            .map(|p| !p.trim().is_empty() && Path::new(p.trim()).is_file())
            .unwrap_or(false);

    let https_url_is_https = trimmed_https_url
        .map(|u| u.to_ascii_lowercase().starts_with("https://"))
        .unwrap_or(false);

    let https_status = match config.lan_tls_mode {
        LanTlsMode::None => {
            if https_url_is_https {
                LanHttpsStatus::HttpsVerified
            } else {
                warnings.push(
                    "Plain HTTP on LAN breaks mobile PWA offline install, Service Workers, WebAuthn/Passkeys, and Secure session cookies. Configure Caddy Local CA, custom TLS cert, or Tailscale/WireGuard HTTPS (ADR-0009)."
                        .to_string(),
                );
                LanHttpsStatus::InsecureLanHttp
            }
        }
        LanTlsMode::CaddyLocalCa | LanTlsMode::TailscaleWireguard => {
            if https_url_is_https {
                LanHttpsStatus::HttpsVerified
            } else {
                warnings.push(
                    "TLS mode selected but no https:// public URL is configured yet; set publicHttpsUrl (e.g. https://yesson.local or your Tailscale HTTPS hostname)."
                        .to_string(),
                );
                LanHttpsStatus::Unconfigured
            }
        }
        LanTlsMode::CustomTlsCert => {
            if custom_cert_ready && https_url_is_https {
                LanHttpsStatus::HttpsVerified
            } else {
                warnings.push(
                    "Custom TLS cert mode requires readable certificate and private key files plus an https:// public URL."
                        .to_string(),
                );
                LanHttpsStatus::Unconfigured
            }
        }
    };

    let pwa_and_webauthn_ready = matches!(
        https_status,
        LanHttpsStatus::HttpsVerified | LanHttpsStatus::LoopbackSecureOrigin
    );

    let lan_urls: Vec<String> = detected_lan_ips
        .iter()
        .map(|ip| {
            if https_status == LanHttpsStatus::HttpsVerified {
                format!("https://{ip}:{server_port}")
            } else {
                format!("http://{ip}:{server_port}")
            }
        })
        .collect();

    let primary_url = if let Some(u) = trimmed_https_url {
        u.trim_end_matches('/').to_string()
    } else if let Some(first_lan) = lan_urls.first() {
        first_lan.clone()
    } else {
        format!("http://127.0.0.1:{server_port}")
    };

    LanStatusSummary {
        bind_mode: BindMode::Lan,
        bind_host,
        require_auth: config.require_auth,
        lan_tls_mode: config.lan_tls_mode,
        https_status,
        pwa_and_webauthn_ready,
        primary_url,
        lan_ipv4_addresses: detected_lan_ips,
        lan_urls,
        supported_lan_tls_paths,
        warnings,
    }
}

/// Static Windows PowerShell script for the native folder picker dialog.
/// ZERO string interpolation is used — the optional initial directory is passed strictly
/// through `YESSON_INITIAL_DATA_DIR`, eliminating PowerShell 5.1 ASCII/Unicode smart-quote
/// (`U+2018`..`U+201B`) breakout and command-injection vectors (`BUG-037`).
pub const WINDOWS_FOLDER_PICKER_SCRIPT: &str = "\
Add-Type -AssemblyName System.Windows.Forms; \
$dlg = New-Object System.Windows.Forms.FolderBrowserDialog; \
$dlg.Description = 'Select Yesson Local Host Data Directory (local SSD/NVMe only)'; \
$dlg.ShowNewFolderButton = $true; \
$init = $env:YESSON_INITIAL_DATA_DIR; \
if ($init -and (Test-Path -LiteralPath $init)) { $dlg.SelectedPath = $init }; \
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dlg.SelectedPath }";

/// Builds the safe PowerShell invocation arguments and child environment for the Windows
/// folder picker dialog without ever interpolating `initial_dir` into script source.
pub fn build_windows_picker_args_and_env(
    initial_dir: Option<&str>,
) -> (Vec<String>, Vec<(String, String)>) {
    let args = vec![
        "-NoProfile".to_string(),
        "-NonInteractive".to_string(),
        "-STA".to_string(),
        "-Command".to_string(),
        WINDOWS_FOLDER_PICKER_SCRIPT.to_string(),
    ];
    let mut env_pairs = Vec::new();
    if let Some(dir) = initial_dir.map(str::trim).filter(|s| !s.is_empty()) {
        env_pairs.push(("YESSON_INITIAL_DATA_DIR".to_string(), dir.to_string()));
    }
    (args, env_pairs)
}

/// Opens a native OS folder picker dialog without string-interpolating paths into shell scripts.
pub fn open_native_data_dir_picker(initial_dir: Option<&str>) -> DataDirPickResult {
    let picked: Result<Option<String>, String> = {
        #[cfg(target_os = "windows")]
        {
            let (args, env_pairs) = build_windows_picker_args_and_env(initial_dir);
            let mut cmd = Command::new("powershell");
            cmd.args(&args).env_remove("YESSON_INITIAL_DATA_DIR");
            for (k, v) in env_pairs {
                cmd.env(k, v);
            }
            cmd.output()
                .map_err(|e| format!("Failed to launch Windows folder picker: {e}"))
                .map(|out| {
                    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
                    if s.is_empty() { None } else { Some(s) }
                })
        }
        #[cfg(target_os = "macos")]
        {
            let _ = initial_dir;
            Command::new("osascript")
                .args([
                    "-e",
                    "POSIX path of (choose folder with prompt \"Select Yesson Local Host Data Directory\")",
                ])
                .output()
                .map_err(|e| format!("Failed to launch macOS folder picker: {e}"))
                .map(|out| {
                    if !out.status.success() {
                        return None;
                    }
                    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
                    if s.is_empty() { None } else { Some(s) }
                })
        }
        #[cfg(all(unix, not(target_os = "macos")))]
        {
            let _ = initial_dir;
            Command::new("zenity")
                .args([
                    "--file-selection",
                    "--directory",
                    "--title=Select Yesson Local Host Data Directory",
                ])
                .output()
                .map_err(|e| format!("Failed to launch Linux folder picker (zenity): {e}"))
                .map(|out| {
                    if !out.status.success() {
                        return None;
                    }
                    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
                    if s.is_empty() { None } else { Some(s) }
                })
        }
    };

    match picked {
        Ok(Some(selected)) => {
            let validation = validate_data_dir(&selected);
            DataDirPickResult {
                selected_path: Some(selected),
                cancelled: false,
                error: validation.error.clone(),
                validation: Some(validation),
            }
        }
        Ok(None) => DataDirPickResult {
            selected_path: None,
            cancelled: true,
            validation: None,
            error: None,
        },
        Err(err) => DataDirPickResult {
            selected_path: None,
            cancelled: false,
            validation: None,
            error: Some(err),
        },
    }
}

#[derive(Debug, Clone)]
pub struct HostSecrets {
    pub auth_secret: String,
    pub host_admin_token: String,
    pub postgres_password: String,
    pub postgres_password_file: PathBuf,
}

#[cfg(target_os = "windows")]
fn current_windows_user_sid() -> Result<String, String> {
    let out = Command::new("whoami")
        .args(["/user", "/fo", "csv", "/nh"])
        .output()
        .map_err(|e| format!("Failed to query Windows user SID via whoami: {e}"))?;
    if !out.status.success() {
        return Err("whoami /user failed while resolving owner SID".to_string());
    }
    let line = String::from_utf8_lossy(&out.stdout);
    let trimmed = line.trim();
    // Format: "DOMAIN\User","S-1-5-21-..."
    let sid = trimmed
        .rsplit(',')
        .next()
        .map(|s| s.trim().trim_matches('"'))
        .filter(|s| s.starts_with("S-1-"))
        .ok_or_else(|| format!("Unexpected whoami /user output: '{trimmed}'"))?;
    Ok(sid.to_string())
}

/// Enforces owner-only permissions (`0600` for files / `0700` for dirs on Unix;
/// inherited-ACL-stripped owner-SID-only ACL via `icacls` on Windows).
pub fn enforce_owner_only_permissions(path: &Path, is_dir: bool) -> Result<(), String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = if is_dir { 0o700 } else { 0o600 };
        fs::set_permissions(path, fs::Permissions::from_mode(mode)).map_err(|e| {
            format!(
                "Failed to enforce mode {mode:o} on '{}': {e}",
                path.display()
            )
        })?;
        Ok(())
    }
    #[cfg(target_os = "windows")]
    {
        let _ = is_dir;
        let sid = current_windows_user_sid()?;
        let grant_arg = format!("*{sid}:(F)");
        let out = Command::new("icacls")
            .arg(path)
            .args(["/inheritance:r", "/grant:r", &grant_arg])
            .output()
            .map_err(|e| format!("Failed to invoke icacls on '{}': {e}", path.display()))?;
        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr);
            return Err(format!(
                "icacls failed to restrict permissions on '{}': {}",
                path.display(),
                stderr.trim()
            ));
        }
        Ok(())
    }
    #[cfg(all(not(unix), not(target_os = "windows")))]
    {
        let _ = (path, is_dir);
        Ok(())
    }
}

fn ensure_data_dir_layout(data_dir: &Path) -> Result<HostSecrets, String> {
    for sub in ["postgres", "blobs", "backups", "logs", "secrets"] {
        let sub_path = data_dir.join(sub);
        fs::create_dir_all(&sub_path)
            .map_err(|e| format!("Failed to prepare data subdirectory '{sub}': {e}"))?;
    }

    let secrets_dir = data_dir.join("secrets");
    enforce_owner_only_permissions(&secrets_dir, true)?;

    let auth_secret = load_or_create_secret_file(&secrets_dir.join("auth.secret"))?;
    let host_admin_token = load_or_create_secret_file(&secrets_dir.join("host-admin.token"))?;
    let postgres_password_file = secrets_dir.join("postgres.password");
    let postgres_password = load_or_create_secret_file(&postgres_password_file)?;

    Ok(HostSecrets {
        auth_secret,
        host_admin_token,
        postgres_password,
        postgres_password_file,
    })
}

fn load_or_create_secret_file(path: &Path) -> Result<String, String> {
    if let Ok(existing) = fs::read_to_string(path) {
        let trimmed = existing.trim();
        if trimmed.len() >= 32 {
            enforce_owner_only_permissions(path, false)?;
            return Ok(trimmed.to_string());
        }
    }
    let generated = try_generate_high_entropy_secret()?;
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(path)
            .map_err(|e| format!("Failed to create secret file '{}': {e}", path.display()))?;
        file.write_all(format!("{generated}\n").as_bytes())
            .map_err(|e| format!("Failed to write secret file '{}': {e}", path.display()))?;
    }
    #[cfg(not(unix))]
    {
        fs::write(path, format!("{generated}\n"))
            .map_err(|e| format!("Failed to write secret file '{}': {e}", path.display()))?;
    }
    enforce_owner_only_permissions(path, false)?;
    Ok(generated)
}

fn ensure_postgres_initialized(
    initdb_bin: Option<&Path>,
    pgdata: &Path,
    pwfile: &Path,
) -> Result<bool, String> {
    if pgdata.join("PG_VERSION").is_file() {
        return Ok(false);
    }
    let Some(initdb) = initdb_bin else {
        return Ok(false);
    };
    fs::create_dir_all(pgdata)
        .map_err(|e| format!("Failed to create PGDATA '{}': {e}", pgdata.display()))?;
    let out = Command::new(initdb)
        .args([
            "-D",
            &pgdata.to_string_lossy(),
            "--username=postgres",
            "--auth=scram-sha-256",
            "--encoding=UTF8",
            "--pwfile",
            &pwfile.to_string_lossy(),
        ])
        .output()
        .map_err(|e| format!("Failed to invoke initdb '{}': {e}", initdb.display()))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        return Err(format!(
            "initdb failed while initializing authenticated PostgreSQL cluster: {}",
            stderr.trim()
        ));
    }
    Ok(true)
}

/// Constructs the deterministic environment map passed to the managed `yesson-server` process.
/// Uses authenticated local PostgreSQL credentials (`scram-sha-256`), reconciles `LocalOnly`
/// + `require_auth: false` with `apps/server/src/app.ts`, and wires TLS & web-dist paths.
pub fn build_server_environment(
    config: &HostConfig,
    ports: &HostPortAllocation,
    auth_secret: &str,
    host_admin_token: &str,
    postgres_password: &str,
    web_dist_dir: Option<&Path>,
) -> HashMap<String, String> {
    let data_dir = PathBuf::from(&config.data_dir);
    let blob_dir = data_dir.join("blobs");
    let backup_dir = data_dir.join("backups");
    let lan_status = evaluate_lan_status(config, ports.server_port, Vec::new());

    // Defensively enforce REQUIRE_AUTH=true on LAN bind even if called directly.
    let effective_require_auth = match config.bind_mode {
        BindMode::Lan => true,
        BindMode::LocalOnly => config.require_auth,
    };

    let mut env = HashMap::new();
    env.insert("NODE_ENV".to_string(), "production".to_string());
    env.insert("HOST".to_string(), config.bind_mode.bind_host().to_string());
    env.insert("PORT".to_string(), ports.server_port.to_string());
    env.insert(
        "HOCUSPOCUS_PORT".to_string(),
        ports.hocuspocus_port.to_string(),
    );
    env.insert("ENABLE_HOCUSPOCUS".to_string(), "true".to_string());
    env.insert("ENABLE_PG_BOSS".to_string(), "true".to_string());
    env.insert("SERVE_WEB_DIST".to_string(), "true".to_string());
    if let Some(dist) = web_dist_dir {
        let s = dist.to_string_lossy();
        if !s.trim().is_empty() {
            env.insert("WEB_DIST_DIR".to_string(), s.to_string());
        }
    }
    env.insert(
        "REQUIRE_AUTH".to_string(),
        if effective_require_auth {
            "true"
        } else {
            "false"
        }
        .to_string(),
    );
    env.insert(
        "YESSON_LOCAL_ONLY".to_string(),
        if config.bind_mode == BindMode::LocalOnly {
            "true"
        } else {
            "false"
        }
        .to_string(),
    );
    env.insert(
        "YESSON_SECURITY_PRESET".to_string(),
        if config.bind_mode == BindMode::LocalOnly {
            "local_only".to_string()
        } else {
            config.security_preset.clone()
        },
    );
    env.insert("YESSON_DATA_DIR".to_string(), config.data_dir.clone());
    env.insert("BLOB_STORE_DRIVER".to_string(), "local-fs".to_string());
    env.insert(
        "BLOB_STORE_LOCAL_DIR".to_string(),
        blob_dir.to_string_lossy().to_string(),
    );
    env.insert(
        "BACKUP_ROOT".to_string(),
        backup_dir.to_string_lossy().to_string(),
    );
    env.insert(
        "DATABASE_URL".to_string(),
        format!(
            "postgres://postgres:{postgres_password}@127.0.0.1:{}/yesson",
            ports.postgres_port
        ),
    );
    env.insert("AUTH_BASE_URL".to_string(), lan_status.primary_url);
    env.insert("AUTH_SECRET".to_string(), auth_secret.to_string());
    env.insert(
        "HOST_ADMIN_TOKEN".to_string(),
        host_admin_token.to_string(),
    );
    env.insert("HOST_ADMIN_ALLOW_LOOPBACK".to_string(), "true".to_string());
    env.insert(
        "HOST_ADMIN_LOOPBACK_ONLY".to_string(),
        if config.bind_mode == BindMode::LocalOnly {
            "true"
        } else {
            "false"
        }
        .to_string(),
    );
    if let Some(ref uc) = config.usercontent_origin {
        if !uc.trim().is_empty() {
            env.insert("USERCONTENT_ORIGIN".to_string(), uc.trim().to_string());
        }
    }
    let tls_mode_str = match config.lan_tls_mode {
        LanTlsMode::None => "none",
        LanTlsMode::CaddyLocalCa => "caddy_local_ca",
        LanTlsMode::CustomTlsCert => "custom_tls_cert",
        LanTlsMode::TailscaleWireguard => "tailscale_wireguard",
    };
    env.insert("YESSON_LAN_TLS_MODE".to_string(), tls_mode_str.to_string());
    if config.bind_mode == BindMode::Lan && config.lan_tls_mode == LanTlsMode::CustomTlsCert {
        if let Some(ref cert) = config.custom_tls_cert_path {
            if !cert.trim().is_empty() {
                env.insert("YESSON_TLS_CERT_PATH".to_string(), cert.trim().to_string());
            }
        }
        if let Some(ref key) = config.custom_tls_key_path {
            if !key.trim().is_empty() {
                env.insert("YESSON_TLS_KEY_PATH".to_string(), key.trim().to_string());
            }
        }
    }
    env
}

// ---------------------------------------------------------------------------
// HostManager Implementation
// ---------------------------------------------------------------------------

impl HostManager {
    #[cfg(test)]
    pub fn new(config: HostConfig, config_file_path: Option<PathBuf>) -> Self {
        Self::new_with_binaries(config, config_file_path, TrustedRuntimeBinaries::default())
    }

    pub fn new_with_binaries(
        config: HostConfig,
        config_file_path: Option<PathBuf>,
        trusted_binaries: TrustedRuntimeBinaries,
    ) -> Self {
        let initial_ports = HostPortAllocation {
            server_port: config.preferred_server_port,
            hocuspocus_port: config.preferred_hocuspocus_port,
            postgres_port: config.preferred_postgres_port,
            reallocated: Vec::new(),
        };

        let inner = HostManagerInner {
            config,
            trusted_binaries,
            config_file_path,
            state: HostLifecycleState::Bootstrap,
            desired_running: false,
            ports: initial_ports,
            postgres: ManagedProcessSlot::new("postgres"),
            server: ManagedProcessSlot::new("yesson-server"),
            last_crash_reason: None,
            logs: HostLogBuffer::new(DEFAULT_MAX_LOG_ENTRIES),
            log_sink: None,
            status_sink: None,
        };

        let manager = Self {
            inner: Arc::new(Mutex::new(inner)),
            log_seq: Arc::new(AtomicU64::new(0)),
            supervisor_stop: Arc::new(AtomicBool::new(false)),
            supervisor_thread: Mutex::new(None),
        };

        manager.record_log(
            HostLogLevel::Info,
            HostLogComponent::Bootstrap,
            "Host lifecycle controller initialized in bootstrap mode (operational with Postgres & yesson-server stopped).",
        );

        manager
    }

    pub fn load_or_default_with_bundle(
        config_file_path: PathBuf,
        default_data_dir: PathBuf,
        exe_dir: Option<&Path>,
        resource_dir: Option<&Path>,
    ) -> Self {
        let cfg = fs::read_to_string(&config_file_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<HostConfig>(&raw).ok())
            .unwrap_or_else(|| {
                HostConfig::default_for_data_dir(default_data_dir.to_string_lossy().to_string())
            });
        let trusted_binaries = resolve_trusted_binaries(exe_dir, resource_dir);
        Self::new_with_binaries(cfg, Some(config_file_path), trusted_binaries)
    }

    #[cfg(test)]
    pub fn set_test_binaries(&self, binaries: TrustedRuntimeBinaries) {
        if let Ok(mut guard) = self.inner.lock() {
            guard.trusted_binaries = binaries;
        }
    }

    pub fn set_event_sinks(&self, log_sink: Option<LogEventSink>, status_sink: Option<StatusEventSink>) {
        if let Ok(mut guard) = self.inner.lock() {
            guard.log_sink = log_sink;
            guard.status_sink = status_sink;
        }
    }

    pub fn record_log(&self, level: HostLogLevel, component: HostLogComponent, message: &str) {
        let (clean, redacted) = redact_log_message(message);
        let seq = self.log_seq.fetch_add(1, Ordering::Relaxed) + 1;
        let entry = HostLogEntry {
            seq,
            timestamp_ms: now_millis(),
            level,
            component,
            message: clean,
            redacted,
        };

        let sink = {
            let Ok(mut guard) = self.inner.lock() else {
                return;
            };
            guard.logs.push(entry.clone());
            guard.log_sink.clone()
        };

        if let Some(cb) = sink {
            cb(&entry);
        }
    }

    fn emit_status_snapshot(&self) {
        let (snapshot, sink) = {
            let Ok(guard) = self.inner.lock() else {
                return;
            };
            (self.build_status_locked(&guard), guard.status_sink.clone())
        };
        if let Some(cb) = sink {
            cb(&snapshot);
        }
    }

    fn persist_config_locked(guard: &HostManagerInner) -> Result<(), String> {
        let Some(ref path) = guard.config_file_path else {
            return Ok(());
        };
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create host config directory: {e}"))?;
        }
        let json = serde_json::to_string_pretty(&guard.config)
            .map_err(|e| format!("Failed to serialize host config: {e}"))?;
        fs::write(path, json).map_err(|e| format!("Failed to persist host config: {e}"))
    }

    fn build_status_locked(&self, guard: &HostManagerInner) -> HostStatusSnapshot {
        let pg_status = guard.postgres.status();
        let srv_status = guard.server.status();
        let bootstrap_mode = !pg_status.running || !srv_status.running;
        let lan_ips = detect_lan_ipv4_addresses();
        let lan_status = evaluate_lan_status(&guard.config, guard.ports.server_port, lan_ips);

        HostStatusSnapshot {
            state: guard.state,
            bootstrap_mode,
            bind_mode: guard.config.bind_mode,
            bind_host: guard.config.bind_mode.bind_host().to_string(),
            data_dir: guard.config.data_dir.clone(),
            require_auth: guard.config.require_auth,
            security_preset: guard.config.security_preset.clone(),
            ports: guard.ports.clone(),
            postgres: pg_status,
            server: srv_status,
            lan_status,
            total_restarts: guard.postgres.restart_count + guard.server.restart_count,
            last_crash_reason: guard.last_crash_reason.clone(),
            log_count: guard.logs.entries.len(),
            latest_log_seq: self.log_seq.load(Ordering::Relaxed),
        }
    }

    pub fn get_config(&self) -> Result<HostConfig, String> {
        self.inner
            .lock()
            .map(|g| g.config.clone())
            .map_err(|_| "HostManager mutex poisoned".to_string())
    }

    pub fn get_status(&self) -> Result<HostStatusSnapshot, String> {
        let guard = self
            .inner
            .lock()
            .map_err(|_| "HostManager mutex poisoned".to_string())?;
        Ok(self.build_status_locked(&guard))
    }

    pub fn get_lan_status(&self) -> Result<LanStatusSummary, String> {
        let guard = self
            .inner
            .lock()
            .map_err(|_| "HostManager mutex poisoned".to_string())?;
        Ok(evaluate_lan_status(
            &guard.config,
            guard.ports.server_port,
            detect_lan_ipv4_addresses(),
        ))
    }

    /// Returns safe, secret-free loopback PostgreSQL & MCP connection details for
    /// `Settings -> Search & RAG` (DBeaver/pgAdmin + MCP stdio copy snippet).
    /// NEVER includes passwords, tokens, or secret material.
    pub fn get_local_db_info(&self) -> Result<LocalDbInfo, String> {
        let guard = self
            .inner
            .lock()
            .map_err(|_| "HostManager mutex poisoned".to_string())?;
        let postgres_port = guard.ports.postgres_port;
        let server_port = guard.ports.server_port;
        let server_url = format!("http://127.0.0.1:{server_port}");
        let data_dir = guard.config.data_dir.clone();
        let postgres_data_dir = PathBuf::from(&data_dir)
            .join("postgres")
            .to_string_lossy()
            .to_string();
        let postgres_binary_found = guard.trusted_binaries.postgres_bin.is_some();
        let server_binary_found = guard.trusted_binaries.server_bin.is_some();
        let pgvector_bundled =
            is_pgvector_bundled_for_postgres(guard.trusted_binaries.postgres_bin.as_deref());
        let runtime_staged = postgres_binary_found && server_binary_found;
        let running = guard.state == HostLifecycleState::Running
            && guard.server.child.is_some();

        let mcp_config = serde_json::json!({
            "mcpServers": {
                "yesson-local": {
                    "command": "npx",
                    "args": ["-y", "@yesson/mcp", "--stdio"],
                    "env": {
                        "YESSON_API_URL": server_url,
                        "YESSON_API_TOKEN": "<PASTE_YOUR_YESSON_INTEGRATION_TOKEN>"
                    }
                }
            }
        });
        let mcp_stdio_config_json =
            serde_json::to_string_pretty(&mcp_config).unwrap_or_else(|_| "{}".to_string());

        Ok(LocalDbInfo {
            running,
            state: guard.state,
            bind_mode: guard.config.bind_mode,
            postgres_host: "127.0.0.1".to_string(),
            postgres_port,
            database_name: "yesson".to_string(),
            postgres_user: "postgres".to_string(),
            server_url,
            data_dir,
            postgres_data_dir,
            postgres_binary_found,
            server_binary_found,
            pgvector_bundled,
            runtime_staged,
            mcp_stdio_config_json,
        })
    }

    /// Validates and opens the configured local-host data directory in the OS file manager
    /// using direct argv invocation (zero shell interpolation).
    pub fn open_data_dir(&self) -> Result<String, String> {
        let raw_dir = {
            let guard = self
                .inner
                .lock()
                .map_err(|_| "HostManager mutex poisoned".to_string())?;
            guard.config.data_dir.clone()
        };
        let validation = validate_data_dir(&raw_dir);
        if !validation.valid {
            return Err(validation
                .error
                .unwrap_or_else(|| "Invalid local-host data directory".to_string()));
        }
        let target = PathBuf::from(&validation.normalized_path);
        fs::create_dir_all(&target)
            .map_err(|e| format!("Failed to ensure data directory exists: {e}"))?;
        let canonical = fs::canonicalize(&target).unwrap_or(target);

        #[cfg(target_os = "windows")]
        {
            Command::new("explorer")
                .arg(&canonical)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|e| format!("Failed to open data directory in Explorer: {e}"))?;
        }
        #[cfg(target_os = "macos")]
        {
            Command::new("open")
                .arg(&canonical)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|e| format!("Failed to open data directory in Finder: {e}"))?;
        }
        #[cfg(all(unix, not(target_os = "macos")))]
        {
            Command::new("xdg-open")
                .arg(&canonical)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|e| format!("Failed to open data directory in file manager: {e}"))?;
        }

        Ok(canonical.to_string_lossy().to_string())
    }

    pub fn get_logs(
        &self,
        since_seq: Option<u64>,
        limit: Option<usize>,
        component: Option<HostLogComponent>,
    ) -> Result<Vec<HostLogEntry>, String> {
        let guard = self
            .inner
            .lock()
            .map_err(|_| "HostManager mutex poisoned".to_string())?;
        Ok(guard.logs.query(since_seq, limit, component))
    }

    pub fn clear_logs(&self) -> Result<(), String> {
        let mut guard = self
            .inner
            .lock()
            .map_err(|_| "HostManager mutex poisoned".to_string())?;
        guard.logs.entries.clear();
        Ok(())
    }

    /// Strictly validates IPC `host_save_config` JSON input, rejecting any WebView attempt
    /// to override managed binary paths or argument arrays (`BUG-037`).
    pub fn save_config_from_ipc(&self, raw: serde_json::Value) -> Result<HostConfig, String> {
        let Some(obj) = raw.as_object() else {
            return Err("Invalid host config payload: expected JSON object".to_string());
        };
        for key in FORBIDDEN_IPC_BINARY_KEYS {
            if obj.contains_key(*key) {
                return Err(format!(
                    "Security policy: WebView IPC cannot override managed binary setting '{key}'. Runtime binaries are resolved exclusively from trusted app bundle / allowlisted install paths."
                ));
            }
        }
        let parsed: HostConfig = serde_json::from_value(raw)
            .map_err(|e| format!("Invalid host configuration payload: {e}"))?;
        self.save_config(parsed)
    }

    pub fn save_config(&self, config: HostConfig) -> Result<HostConfig, String> {
        validate_host_config(&config)?;
        {
            let mut guard = self
                .inner
                .lock()
                .map_err(|_| "HostManager mutex poisoned".to_string())?;
            guard.config = config.clone();
            Self::persist_config_locked(&guard)?;
        }
        self.record_log(
            HostLogLevel::Info,
            HostLogComponent::Supervisor,
            &format!(
                "Saved host configuration (bind_mode={:?}, require_auth={}, preset={}, data_dir={}).",
                config.bind_mode, config.require_auth, config.security_preset, config.data_dir
            ),
        );
        self.emit_status_snapshot();
        Ok(config)
    }

    pub fn allocate_ports(&self) -> Result<HostPortAllocation, String> {
        let (bind_mode, pref_srv, pref_hp, pref_pg) = {
            let guard = self
                .inner
                .lock()
                .map_err(|_| "HostManager mutex poisoned".to_string())?;
            (
                guard.config.bind_mode,
                guard.config.preferred_server_port,
                guard.config.preferred_hocuspocus_port,
                guard.config.preferred_postgres_port,
            )
        };

        let allocation = allocate_host_ports(bind_mode, pref_srv, pref_hp, pref_pg)?;
        {
            let mut guard = self
                .inner
                .lock()
                .map_err(|_| "HostManager mutex poisoned".to_string())?;
            guard.ports = allocation.clone();
        }
        self.record_log(
            HostLogLevel::Info,
            HostLogComponent::Supervisor,
            &format!(
                "Allocated ports (server={}, hocuspocus={}, postgres={}, reallocated={:?}).",
                allocation.server_port,
                allocation.hocuspocus_port,
                allocation.postgres_port,
                allocation.reallocated
            ),
        );
        self.emit_status_snapshot();
        Ok(allocation)
    }

    pub fn set_data_dir(&self, raw_path: &str) -> Result<DataDirValidationResult, String> {
        let validation = validate_data_dir(raw_path);
        if !validation.valid {
            return Err(validation
                .error
                .unwrap_or_else(|| "Invalid data directory".to_string()));
        }

        {
            let mut guard = self
                .inner
                .lock()
                .map_err(|_| "HostManager mutex poisoned".to_string())?;
            if guard.postgres.child.is_some() || guard.server.child.is_some() {
                return Err(
                    "Stop the local host before changing the PostgreSQL data directory."
                        .to_string(),
                );
            }
            let _ = ensure_data_dir_layout(Path::new(&validation.normalized_path))?;
            guard.config.data_dir = validation.normalized_path.clone();
            Self::persist_config_locked(&guard)?;
        }

        self.record_log(
            HostLogLevel::Info,
            HostLogComponent::Bootstrap,
            &format!(
                "Updated host data directory to '{}'.",
                validation.normalized_path
            ),
        );
        self.emit_status_snapshot();
        Ok(validation)
    }

    pub fn pick_data_dir(&self, apply_selection: bool) -> Result<DataDirPickResult, String> {
        let current_dir = self
            .inner
            .lock()
            .map(|g| g.config.data_dir.clone())
            .map_err(|_| "HostManager mutex poisoned".to_string())?;

        let result = open_native_data_dir_picker(Some(&current_dir));
        if apply_selection && !result.cancelled {
            if let Some(ref chosen) = result.selected_path {
                if result
                    .validation
                    .as_ref()
                    .map(|v| v.valid)
                    .unwrap_or(false)
                {
                    let _ = self.set_data_dir(chosen)?;
                }
            }
        }
        Ok(result)
    }

    /// Switches between `LocalOnly` (`127.0.0.1`) and `Lan` (`0.0.0.0`) bind modes.
    /// Enforces `MS-14`: LAN bind strictly requires `require_auth == true` and updates
    /// HTTPS-on-LAN status immediately. Works in bootstrap mode even when stopped.
    pub fn switch_bind_mode(
        &self,
        req: SwitchBindModeRequest,
    ) -> Result<HostStatusSnapshot, String> {
        let was_running: bool;
        let next_config = {
            let guard = self
                .inner
                .lock()
                .map_err(|_| "HostManager mutex poisoned".to_string())?;
            was_running = guard.desired_running
                || guard.postgres.child.is_some()
                || guard.server.child.is_some();

            let mut updated = guard.config.clone();
            updated.bind_mode = req.bind_mode;

            if let Some(auth_flag) = req.require_auth {
                updated.require_auth = auth_flag;
            }
            if let Some(tls_mode) = req.lan_tls_mode {
                updated.lan_tls_mode = tls_mode;
            }
            if let Some(https_url) = req.public_https_url {
                let trimmed = https_url.trim().to_string();
                updated.public_https_url = if trimmed.is_empty() {
                    None
                } else {
                    Some(trimmed)
                };
            }
            if let Some(cert_path) = req.custom_tls_cert_path {
                updated.custom_tls_cert_path = Some(cert_path);
            }
            if let Some(key_path) = req.custom_tls_key_path {
                updated.custom_tls_key_path = Some(key_path);
            }

            match req.bind_mode {
                BindMode::LocalOnly => {
                    updated.security_preset = "local_only".to_string();
                }
                BindMode::Lan => {
                    // Enforce MS-14: LAN bind strictly requires auth enabled
                    if !updated.require_auth {
                        return Err(
                            "MS-14 security invariant: LAN bind (0.0.0.0) requires authentication enabled (require_auth = true). Enable authentication before switching to LAN mode."
                                .to_string(),
                        );
                    }
                    if updated.security_preset.eq_ignore_ascii_case("local_only") {
                        updated.security_preset = "medium".to_string();
                    }
                }
            }

            validate_host_config(&updated)?;
            updated
        };

        {
            let mut guard = self
                .inner
                .lock()
                .map_err(|_| "HostManager mutex poisoned".to_string())?;
            guard.config = next_config.clone();
            Self::persist_config_locked(&guard)?;
        }

        self.record_log(
            HostLogLevel::Info,
            HostLogComponent::Supervisor,
            &format!(
                "Switched bind mode to {:?} (host={}, require_auth={}, tls_mode={:?}).",
                next_config.bind_mode,
                next_config.bind_mode.bind_host(),
                next_config.require_auth,
                next_config.lan_tls_mode
            ),
        );

        if was_running && req.restart_if_running.unwrap_or(true) {
            return self.restart();
        }

        self.emit_status_snapshot();
        self.get_status()
    }

    fn spawn_managed_child(
        &self,
        component: HostLogComponent,
        program: &str,
        args: &[String],
        env_map: &HashMap<String, String>,
        working_dir: Option<&str>,
    ) -> Result<Child, String> {
        let mut cmd = Command::new(program);
        cmd.args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .envs(env_map);

        if let Some(dir) = working_dir {
            if !dir.trim().is_empty() && Path::new(dir).is_dir() {
                cmd.current_dir(dir);
            }
        }

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to spawn {:?} process '{program}': {e}", component))?;

        let pid = child.id();
        self.record_log(
            HostLogLevel::Info,
            component,
            &format!("Spawned {:?} process (pid={pid}).", component),
        );

        if let Some(stdout) = child.stdout.take() {
            self.spawn_log_reader(stdout, component, HostLogLevel::Info);
        }
        if let Some(stderr) = child.stderr.take() {
            self.spawn_log_reader(stderr, component, HostLogLevel::Warn);
        }

        Ok(child)
    }

    fn spawn_log_reader<R: std::io::Read + Send + 'static>(
        &self,
        reader: R,
        component: HostLogComponent,
        default_level: HostLogLevel,
    ) {
        let inner = Arc::clone(&self.inner);
        let log_seq = Arc::clone(&self.log_seq);

        thread::spawn(move || {
            let buf = BufReader::new(reader);
            for line in buf.lines().map_while(Result::ok) {
                let trimmed = line.trim();
                if trimmed.is_empty() {
                    continue;
                }
                let level = if trimmed.to_ascii_lowercase().contains("error")
                    || trimmed.to_ascii_lowercase().contains("fatal")
                {
                    HostLogLevel::Error
                } else {
                    default_level
                };
                let (clean, redacted) = redact_log_message(trimmed);
                let seq = log_seq.fetch_add(1, Ordering::Relaxed) + 1;
                let entry = HostLogEntry {
                    seq,
                    timestamp_ms: now_millis(),
                    level,
                    component,
                    message: clean,
                    redacted,
                };
                let sink = {
                    let Ok(mut guard) = inner.lock() else {
                        break;
                    };
                    guard.logs.push(entry.clone());
                    guard.log_sink.clone()
                };
                if let Some(cb) = sink {
                    cb(&entry);
                }
            }
        });
    }

    fn terminate_slot(slot: &mut ManagedProcessSlot) {
        if let Some(mut child) = slot.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        slot.pid = None;
    }

    /// Gracefully stops PostgreSQL using `pg_ctl -D <pgdata> -m fast stop` before
    /// falling back to forced process termination if the child does not exit within
    /// `grace_timeout` (`BUG-037`). Returns `true` if exited gracefully, `false` if killed.
    fn graceful_stop_postgres(
        slot: &mut ManagedProcessSlot,
        pg_ctl_bin: Option<&Path>,
        pgdata: &Path,
        grace_timeout: Duration,
    ) -> bool {
        let Some(mut child) = slot.child.take() else {
            slot.pid = None;
            return true;
        };
        let pid = child.id();

        if let Some(pg_ctl) = pg_ctl_bin {
            let _ = Command::new(pg_ctl)
                .args([
                    "-D",
                    &pgdata.to_string_lossy(),
                    "-m",
                    "fast",
                    "-t",
                    &grace_timeout.as_secs().max(1).to_string(),
                    "stop",
                ])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        } else {
            #[cfg(unix)]
            {
                // PostgreSQL fast shutdown signal on Unix when pg_ctl is unavailable
                let _ = Command::new("kill")
                    .args(["-INT", &pid.to_string()])
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status();
            }
            #[cfg(not(unix))]
            {
                let _ = pid;
            }
        }

        let deadline = Instant::now() + grace_timeout;
        loop {
            match child.try_wait() {
                Ok(Some(_)) => {
                    slot.pid = None;
                    return true;
                }
                Ok(None) => {
                    if Instant::now() >= deadline {
                        break;
                    }
                    thread::sleep(Duration::from_millis(25));
                }
                Err(_) => break,
            }
        }

        let _ = child.kill();
        let _ = child.wait();
        slot.pid = None;
        false
    }

    fn ensure_supervisor_running(&self) {
        let Ok(mut handle_guard) = self.supervisor_thread.lock() else {
            return;
        };
        if let Some(ref handle) = *handle_guard {
            if !handle.is_finished() {
                return;
            }
        }

        self.supervisor_stop.store(false, Ordering::SeqCst);
        let inner = Arc::clone(&self.inner);
        let log_seq = Arc::clone(&self.log_seq);
        let stop_flag = Arc::clone(&self.supervisor_stop);

        let handle = thread::spawn(move || {
            Self::supervisor_loop(inner, log_seq, stop_flag);
        });
        *handle_guard = Some(handle);
    }

    fn push_log_shared(
        inner: &Arc<Mutex<HostManagerInner>>,
        log_seq: &Arc<AtomicU64>,
        level: HostLogLevel,
        component: HostLogComponent,
        message: &str,
    ) {
        let (clean, redacted) = redact_log_message(message);
        let seq = log_seq.fetch_add(1, Ordering::Relaxed) + 1;
        let entry = HostLogEntry {
            seq,
            timestamp_ms: now_millis(),
            level,
            component,
            message: clean,
            redacted,
        };
        let sink = {
            let Ok(mut guard) = inner.lock() else {
                return;
            };
            guard.logs.push(entry.clone());
            guard.log_sink.clone()
        };
        if let Some(cb) = sink {
            cb(&entry);
        }
    }

    fn spawn_child_shared(
        inner: &Arc<Mutex<HostManagerInner>>,
        log_seq: &Arc<AtomicU64>,
        component: HostLogComponent,
        program: &str,
        args: &[String],
        env_map: &HashMap<String, String>,
        working_dir: Option<&str>,
    ) -> Result<Child, String> {
        let mut cmd = Command::new(program);
        cmd.args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .envs(env_map);

        if let Some(dir) = working_dir {
            if !dir.trim().is_empty() && Path::new(dir).is_dir() {
                cmd.current_dir(dir);
            }
        }

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to respawn {:?} process '{program}': {e}", component))?;

        let pid = child.id();
        Self::push_log_shared(
            inner,
            log_seq,
            HostLogLevel::Info,
            component,
            &format!("Respawned {:?} process after crash recovery (pid={pid}).", component),
        );

        if let Some(stdout) = child.stdout.take() {
            let inner_c = Arc::clone(inner);
            let seq_c = Arc::clone(log_seq);
            thread::spawn(move || {
                let buf = BufReader::new(stdout);
                for line in buf.lines().map_while(Result::ok) {
                    if !line.trim().is_empty() {
                        Self::push_log_shared(
                            &inner_c,
                            &seq_c,
                            HostLogLevel::Info,
                            component,
                            line.trim(),
                        );
                    }
                }
            });
        }
        if let Some(stderr) = child.stderr.take() {
            let inner_c = Arc::clone(inner);
            let seq_c = Arc::clone(log_seq);
            thread::spawn(move || {
                let buf = BufReader::new(stderr);
                for line in buf.lines().map_while(Result::ok) {
                    if !line.trim().is_empty() {
                        Self::push_log_shared(
                            &inner_c,
                            &seq_c,
                            HostLogLevel::Warn,
                            component,
                            line.trim(),
                        );
                    }
                }
            });
        }

        Ok(child)
    }

    fn supervisor_loop(
        inner: Arc<Mutex<HostManagerInner>>,
        log_seq: Arc<AtomicU64>,
        stop_flag: Arc<AtomicBool>,
    ) {
        while !stop_flag.load(Ordering::SeqCst) {
            let poll_ms = {
                let Ok(guard) = inner.lock() else {
                    break;
                };
                if !guard.desired_running {
                    break;
                }
                guard.config.crash_recovery.poll_interval_ms.max(20)
            };

            thread::sleep(Duration::from_millis(poll_ms));

            if stop_flag.load(Ordering::SeqCst) {
                break;
            }

            // Inspect postgres & server children for unexpected exit
            let mut crashed_components: Vec<(HostLogComponent, Option<i32>, Duration, bool)> =
                Vec::new();

            {
                let Ok(mut guard) = inner.lock() else {
                    break;
                };
                if !guard.desired_running {
                    break;
                }

                let policy = guard.config.crash_recovery.clone();
                let window = Duration::from_secs(policy.crash_window_secs.max(1));
                let now = Instant::now();

                for component in [HostLogComponent::Postgres, HostLogComponent::Server] {
                    let slot = match component {
                        HostLogComponent::Postgres => &mut guard.postgres,
                        HostLogComponent::Server => &mut guard.server,
                        _ => continue,
                    };

                    let exited = match slot.child.as_mut() {
                        Some(child) => match child.try_wait() {
                            Ok(Some(status)) => Some(status.code()),
                            Ok(None) => None,
                            Err(_) => Some(None),
                        },
                        None => None,
                    };

                    if let Some(exit_code) = exited {
                        slot.child = None;
                        slot.pid = None;
                        slot.last_exit_code = exit_code;
                        slot.crash_times
                            .retain(|ts| now.duration_since(*ts) <= window);
                        slot.crash_times.push_back(now);

                        let attempts = slot.crash_times.len() as u32;
                        let exceeded = !policy.enabled || attempts > policy.max_restart_attempts;

                        let shift = attempts.saturating_sub(1).min(10);
                        let backoff_ms = policy
                            .base_backoff_ms
                            .saturating_mul(1u64 << shift)
                            .min(policy.max_backoff_ms);

                        let reason = format!(
                            "{} exited unexpectedly (code={:?}, crash {}/{})",
                            slot.name, exit_code, attempts, policy.max_restart_attempts
                        );
                        slot.last_error = Some(reason.clone());
                        guard.last_crash_reason = Some(reason);
                        guard.state = if exceeded {
                            HostLifecycleState::Crashed
                        } else {
                            HostLifecycleState::Degraded
                        };

                        crashed_components.push((
                            component,
                            exit_code,
                            Duration::from_millis(backoff_ms),
                            exceeded,
                        ));
                    }
                }

                if crashed_components.iter().any(|(_, _, _, exceeded)| *exceeded) {
                    guard.desired_running = false;
                    Self::terminate_slot(&mut guard.server);
                    let pg_ctl = guard.trusted_binaries.pg_ctl_bin.clone();
                    let pgdata = PathBuf::from(&guard.config.data_dir).join("postgres");
                    Self::graceful_stop_postgres(
                        &mut guard.postgres,
                        pg_ctl.as_deref(),
                        &pgdata,
                        Duration::from_secs(5),
                    );
                    guard.state = HostLifecycleState::Crashed;
                }
            }

            for (component, exit_code, backoff, exceeded) in crashed_components {
                if exceeded {
                    Self::push_log_shared(
                        &inner,
                        &log_seq,
                        HostLogLevel::Error,
                        HostLogComponent::Supervisor,
                        &format!(
                            "{:?} exceeded crash-recovery restart limit (last_exit={:?}); entering Crashed bootstrap recovery mode.",
                            component, exit_code
                        ),
                    );
                    return;
                }

                Self::push_log_shared(
                    &inner,
                    &log_seq,
                    HostLogLevel::Warn,
                    HostLogComponent::Supervisor,
                    &format!(
                        "{:?} exited unexpectedly (code={:?}); scheduling crash-recovery restart in {} ms.",
                        component,
                        exit_code,
                        backoff.as_millis()
                    ),
                );

                // Interruptible backoff wait
                let deadline = Instant::now() + backoff;
                while Instant::now() < deadline {
                    if stop_flag.load(Ordering::SeqCst) {
                        return;
                    }
                    let still_desired = inner
                        .lock()
                        .map(|g| g.desired_running)
                        .unwrap_or(false);
                    if !still_desired {
                        return;
                    }
                    thread::sleep(Duration::from_millis(20));
                }

                // Respawn the crashed component using strictly trusted binaries
                let spawn_params = {
                    let Ok(guard) = inner.lock() else {
                        return;
                    };
                    if !guard.desired_running {
                        return;
                    }
                    let (program, args) = match component {
                        HostLogComponent::Postgres => {
                            let pgdata = PathBuf::from(&guard.config.data_dir).join("postgres");
                            let args = if guard.trusted_binaries.postgres_args.is_empty() {
                                vec![
                                    "-D".to_string(),
                                    pgdata.to_string_lossy().to_string(),
                                    "-h".to_string(),
                                    "127.0.0.1".to_string(),
                                    "-p".to_string(),
                                    guard.ports.postgres_port.to_string(),
                                ]
                            } else {
                                guard.trusted_binaries.postgres_args.clone()
                            };
                            (
                                guard
                                    .trusted_binaries
                                    .postgres_bin
                                    .as_ref()
                                    .map(|p| p.to_string_lossy().to_string()),
                                args,
                            )
                        }
                        HostLogComponent::Server => (
                            guard
                                .trusted_binaries
                                .server_bin
                                .as_ref()
                                .map(|p| p.to_string_lossy().to_string()),
                            guard.trusted_binaries.server_args.clone(),
                        ),
                        _ => (None, Vec::new()),
                    };
                    (
                        program,
                        args,
                        guard.config.clone(),
                        guard.ports.clone(),
                        guard
                            .trusted_binaries
                            .working_dir
                            .as_ref()
                            .map(|p| p.to_string_lossy().to_string()),
                        guard.trusted_binaries.web_dist_dir.clone(),
                    )
                };

                let (Some(program), args, cfg, ports, workdir, web_dist_dir) = spawn_params else {
                    continue;
                };

                let secrets = ensure_data_dir_layout(Path::new(&cfg.data_dir));
                let env_map = match (component, secrets) {
                    (HostLogComponent::Server, Ok(s)) => build_server_environment(
                        &cfg,
                        &ports,
                        &s.auth_secret,
                        &s.host_admin_token,
                        &s.postgres_password,
                        web_dist_dir.as_deref(),
                    ),
                    (HostLogComponent::Postgres, _) => {
                        let mut m = HashMap::new();
                        m.insert(
                            "PGDATA".to_string(),
                            PathBuf::from(&cfg.data_dir)
                                .join("postgres")
                                .to_string_lossy()
                                .to_string(),
                        );
                        m.insert("PGPORT".to_string(), ports.postgres_port.to_string());
                        m
                    }
                    _ => HashMap::new(),
                };

                match Self::spawn_child_shared(
                    &inner,
                    &log_seq,
                    component,
                    &program,
                    &args,
                    &env_map,
                    workdir.as_deref(),
                ) {
                    Ok(child) => {
                        let pid = child.id();
                        if let Ok(mut guard) = inner.lock() {
                            if !guard.desired_running {
                                let mut tmp = ManagedProcessSlot::new("aborted");
                                tmp.child = Some(child);
                                Self::terminate_slot(&mut tmp);
                                return;
                            }
                            let slot = match component {
                                HostLogComponent::Postgres => &mut guard.postgres,
                                HostLogComponent::Server => &mut guard.server,
                                _ => continue,
                            };
                            slot.child = Some(child);
                            slot.pid = Some(pid);
                            slot.restart_count += 1;

                            let pg_ok = guard.trusted_binaries.postgres_bin.is_none()
                                || guard.postgres.child.is_some();
                            let srv_ok = guard.trusted_binaries.server_bin.is_none()
                                || guard.server.child.is_some();
                            if pg_ok && srv_ok {
                                guard.state = HostLifecycleState::Running;
                            }
                        }
                    }
                    Err(err) => {
                        Self::push_log_shared(
                            &inner,
                            &log_seq,
                            HostLogLevel::Error,
                            HostLogComponent::Supervisor,
                            &err,
                        );
                    }
                }
            }
        }
    }

    /// Starts the local host stack (PostgreSQL 17 sidecar + `yesson-server`), auto-allocating
    /// free ports, validating `MS-14` invariants, preparing the data directory & CSPRNG secrets,
    /// initializing authenticated PostgreSQL (`scram-sha-256`) when needed, and launching
    /// the crash-recovery supervisor thread using strictly trusted binaries.
    pub fn start(&self) -> Result<HostStatusSnapshot, String> {
        let (cfg, bins) = {
            let guard = self
                .inner
                .lock()
                .map_err(|_| "HostManager mutex poisoned".to_string())?;
            if guard.desired_running
                && (guard.postgres.child.is_some() || guard.server.child.is_some())
            {
                return Ok(self.build_status_locked(&guard));
            }
            (guard.config.clone(), guard.trusted_binaries.clone())
        };

        validate_host_config(&cfg)?;

        if bins.postgres_bin.is_none() && bins.server_bin.is_none() {
            return Err(
                "No trusted managed postgres or yesson-server runtime binary was found in the app bundle or allowlisted installation paths."
                    .to_string(),
            );
        }

        let secrets = ensure_data_dir_layout(Path::new(&cfg.data_dir))?;
        let ports = allocate_host_ports(
            cfg.bind_mode,
            cfg.preferred_server_port,
            cfg.preferred_hocuspocus_port,
            cfg.preferred_postgres_port,
        )?;

        {
            let mut guard = self
                .inner
                .lock()
                .map_err(|_| "HostManager mutex poisoned".to_string())?;
            guard.state = HostLifecycleState::Starting;
            guard.ports = ports.clone();
            guard.postgres.crash_times.clear();
            guard.server.crash_times.clear();
            guard.postgres.last_error = None;
            guard.server.last_error = None;
            guard.last_crash_reason = None;
        }
        self.emit_status_snapshot();

        let working_dir_str = bins
            .working_dir
            .as_ref()
            .map(|p| p.to_string_lossy().to_string());
        let pgdata_path = PathBuf::from(&cfg.data_dir).join("postgres");

        // 1. Start PostgreSQL 17 sidecar (if resolved from trusted bundle/install paths)
        let mut pg_child: Option<Child> = None;
        if let Some(ref pg_bin) = bins.postgres_bin {
            if let Err(err) = ensure_postgres_initialized(
                bins.initdb_bin.as_deref(),
                &pgdata_path,
                &secrets.postgres_password_file,
            ) {
                if let Ok(mut guard) = self.inner.lock() {
                    guard.state = HostLifecycleState::Crashed;
                    guard.postgres.last_error = Some(err.clone());
                    guard.last_crash_reason = Some(err.clone());
                }
                self.record_log(HostLogLevel::Error, HostLogComponent::Postgres, &err);
                self.emit_status_snapshot();
                return Err(err);
            }

            let mut pg_env = HashMap::new();
            pg_env.insert(
                "PGDATA".to_string(),
                pgdata_path.to_string_lossy().to_string(),
            );
            pg_env.insert("PGPORT".to_string(), ports.postgres_port.to_string());
            let pg_args = if bins.postgres_args.is_empty() {
                vec![
                    "-D".to_string(),
                    pgdata_path.to_string_lossy().to_string(),
                    "-h".to_string(),
                    "127.0.0.1".to_string(),
                    "-p".to_string(),
                    ports.postgres_port.to_string(),
                ]
            } else {
                bins.postgres_args.clone()
            };
            let pg_bin_str = pg_bin.to_string_lossy().to_string();
            match self.spawn_managed_child(
                HostLogComponent::Postgres,
                &pg_bin_str,
                &pg_args,
                &pg_env,
                working_dir_str.as_deref(),
            ) {
                Ok(child) => pg_child = Some(child),
                Err(err) => {
                    if let Ok(mut guard) = self.inner.lock() {
                        guard.state = HostLifecycleState::Crashed;
                        guard.postgres.last_error = Some(err.clone());
                        guard.last_crash_reason = Some(err.clone());
                    }
                    self.record_log(HostLogLevel::Error, HostLogComponent::Postgres, &err);
                    self.emit_status_snapshot();
                    return Err(err);
                }
            }
        }

        // 2. Start yesson-server (if resolved from trusted bundle/install paths)
        let mut srv_child: Option<Child> = None;
        if let Some(ref srv_bin) = bins.server_bin {
            let srv_env = build_server_environment(
                &cfg,
                &ports,
                &secrets.auth_secret,
                &secrets.host_admin_token,
                &secrets.postgres_password,
                bins.web_dist_dir.as_deref(),
            );
            let srv_bin_str = srv_bin.to_string_lossy().to_string();
            match self.spawn_managed_child(
                HostLogComponent::Server,
                &srv_bin_str,
                &bins.server_args,
                &srv_env,
                working_dir_str.as_deref(),
            ) {
                Ok(child) => srv_child = Some(child),
                Err(err) => {
                    if let Some(pg) = pg_child.take() {
                        let mut tmp_slot = ManagedProcessSlot::new("postgres");
                        tmp_slot.pid = Some(pg.id());
                        tmp_slot.child = Some(pg);
                        Self::graceful_stop_postgres(
                            &mut tmp_slot,
                            bins.pg_ctl_bin.as_deref(),
                            &pgdata_path,
                            Duration::from_secs(5),
                        );
                    }
                    if let Ok(mut guard) = self.inner.lock() {
                        guard.state = HostLifecycleState::Crashed;
                        guard.server.last_error = Some(err.clone());
                        guard.last_crash_reason = Some(err.clone());
                    }
                    self.record_log(HostLogLevel::Error, HostLogComponent::Server, &err);
                    self.emit_status_snapshot();
                    return Err(err);
                }
            }
        }

        {
            let mut guard = self
                .inner
                .lock()
                .map_err(|_| "HostManager mutex poisoned".to_string())?;
            if let Some(child) = pg_child {
                guard.postgres.pid = Some(child.id());
                guard.postgres.child = Some(child);
            }
            if let Some(child) = srv_child {
                guard.server.pid = Some(child.id());
                guard.server.child = Some(child);
            }
            guard.desired_running = true;
            guard.state = HostLifecycleState::Running;
        }

        self.ensure_supervisor_running();
        self.emit_status_snapshot();
        self.get_status()
    }

    /// Gracefully stops managed `yesson-server` and PostgreSQL sidecar processes (using
    /// `pg_ctl stop -m fast` before fallback kill) and halts the crash-recovery supervisor.
    /// Safe to call repeatedly in bootstrap mode.
    pub fn stop(&self) -> Result<HostStatusSnapshot, String> {
        self.supervisor_stop.store(true, Ordering::SeqCst);

        let pg_stopped_gracefully = {
            let mut guard = self
                .inner
                .lock()
                .map_err(|_| "HostManager mutex poisoned".to_string())?;
            guard.desired_running = false;
            guard.state = HostLifecycleState::Stopping;
            // Stop server before PostgreSQL to avoid abrupt connection drop logs
            Self::terminate_slot(&mut guard.server);
            let pg_ctl = guard.trusted_binaries.pg_ctl_bin.clone();
            let pgdata = PathBuf::from(&guard.config.data_dir).join("postgres");
            let had_pg = guard.postgres.child.is_some();
            let graceful = Self::graceful_stop_postgres(
                &mut guard.postgres,
                pg_ctl.as_deref(),
                &pgdata,
                Duration::from_secs(5),
            );
            guard.state = HostLifecycleState::Stopped;
            !had_pg || graceful
        };

        if let Ok(mut handle_guard) = self.supervisor_thread.lock() {
            if let Some(handle) = handle_guard.take() {
                let _ = handle.join();
            }
        }

        if !pg_stopped_gracefully {
            self.record_log(
                HostLogLevel::Warn,
                HostLogComponent::Postgres,
                "PostgreSQL did not exit within graceful pg_ctl stop -m fast timeout; used fallback termination.",
            );
        }

        self.record_log(
            HostLogLevel::Info,
            HostLogComponent::Supervisor,
            "Stopped local host services cleanly (bootstrap controls remain available).",
        );
        self.emit_status_snapshot();
        self.get_status()
    }

    pub fn restart(&self) -> Result<HostStatusSnapshot, String> {
        self.record_log(
            HostLogLevel::Info,
            HostLogComponent::Supervisor,
            "Restarting local host services...",
        );
        self.stop()?;
        self.start()
    }
}

impl Drop for HostManager {
    fn drop(&mut self) {
        let _ = self.stop();
    }
}

// ---------------------------------------------------------------------------
// Comprehensive Unit & Process-Lifecycle Tests (`cargo test`)
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    fn make_temp_dir(prefix: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "yesson-hm-{prefix}-{}-{}",
            std::process::id(),
            now_millis()
        ));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    fn sleeper_command(secs: u32) -> (String, Vec<String>) {
        #[cfg(target_os = "windows")]
        {
            (
                "powershell".to_string(),
                vec![
                    "-NoProfile".to_string(),
                    "-Command".to_string(),
                    format!("Write-Output 'yesson-child-ready AUTH_SECRET=supersecretvalue12345678901234567890'; Start-Sleep -Seconds {secs}"),
                ],
            )
        }
        #[cfg(not(target_os = "windows"))]
        {
            (
                "sh".to_string(),
                vec![
                    "-c".to_string(),
                    format!("echo 'yesson-child-ready AUTH_SECRET=supersecretvalue12345678901234567890'; sleep {secs}"),
                ],
            )
        }
    }

    fn fast_crash_command() -> (String, Vec<String>) {
        #[cfg(target_os = "windows")]
        {
            (
                "cmd".to_string(),
                vec![
                    "/C".to_string(),
                    "echo simulated-crash-stdout && exit 42".to_string(),
                ],
            )
        }
        #[cfg(not(target_os = "windows"))]
        {
            (
                "sh".to_string(),
                vec![
                    "-c".to_string(),
                    "echo simulated-crash-stdout; exit 42".to_string(),
                ],
            )
        }
    }

    #[test]
    fn bootstrap_mode_works_when_postgres_and_server_are_stopped() {
        let tmp = make_temp_dir("bootstrap");
        let cfg = HostConfig::default_for_data_dir(tmp.to_string_lossy().to_string());
        let mgr = HostManager::new(cfg, Some(tmp.join("host-config.json")));

        let status = mgr.get_status().expect("status in bootstrap mode");
        assert_eq!(status.state, HostLifecycleState::Bootstrap);
        assert!(status.bootstrap_mode);
        assert!(!status.postgres.running);
        assert!(!status.server.running);
        assert_eq!(status.bind_mode, BindMode::LocalOnly);
        assert_eq!(status.bind_host, "127.0.0.1");
        assert!(status.lan_status.pwa_and_webauthn_ready);
        assert_eq!(
            status.lan_status.https_status,
            LanHttpsStatus::LoopbackSecureOrigin
        );

        // Port allocation, log inspection, and bind mode config all work while stopped
        let ports = mgr.allocate_ports().expect("allocate ports while stopped");
        assert_ne!(ports.server_port, ports.hocuspocus_port);
        assert_ne!(ports.server_port, ports.postgres_port);
        assert_ne!(ports.hocuspocus_port, ports.postgres_port);

        let logs = mgr.get_logs(None, Some(50), None).expect("logs readable");
        assert!(logs.len() >= 2);

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn port_auto_allocation_avoids_busy_ports_and_keeps_ports_distinct() {
        // Hold two busy listeners on 127.0.0.1 to force reallocation
        let busy_server = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).expect("bind busy server");
        let busy_server_port = busy_server.local_addr().unwrap().port();

        let busy_pg = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).expect("bind busy pg");
        let busy_pg_port = busy_pg.local_addr().unwrap().port();

        let alloc = allocate_host_ports(
            BindMode::LocalOnly,
            busy_server_port,
            busy_server_port, // intentionally collides with server_port too
            busy_pg_port,
        )
        .expect("auto-allocate around busy ports");

        assert_ne!(alloc.server_port, busy_server_port);
        assert_ne!(alloc.postgres_port, busy_pg_port);
        assert_ne!(alloc.server_port, alloc.hocuspocus_port);
        assert_ne!(alloc.server_port, alloc.postgres_port);
        assert_ne!(alloc.hocuspocus_port, alloc.postgres_port);
        assert!(alloc.reallocated.len() >= 2);

        drop(busy_server);
        drop(busy_pg);
    }

    #[test]
    fn data_dir_validation_rejects_network_shares_and_cloud_sync_folders() {
        let unc = validate_data_dir(r"\\nas-box\yesson-share\data");
        assert!(!unc.valid);
        assert!(unc.is_network_share);
        assert!(unc.error.as_deref().unwrap_or("").contains("Network shares"));

        let onedrive = validate_data_dir(r"C:\Users\Alice\OneDrive\YessonData");
        assert!(!onedrive.valid);
        assert!(onedrive.is_cloud_sync_folder);

        let gdrive = validate_data_dir(r"D:\Google Drive\Yesson");
        assert!(!gdrive.valid);
        assert!(gdrive.is_cloud_sync_folder);

        let tmp = make_temp_dir("valid-data-dir");
        let ok = validate_data_dir(&tmp.to_string_lossy());
        assert!(ok.valid);
        assert!(ok.writable);
        assert!(!ok.is_network_share);
        assert!(!ok.is_cloud_sync_folder);

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn bind_switching_enforces_ms14_lan_auth_invariant_and_reports_lan_https_status() {
        let tmp = make_temp_dir("bind-switch");
        let mut cfg = HostConfig::default_for_data_dir(tmp.to_string_lossy().to_string());
        cfg.require_auth = false; // allowed only while LocalOnly
        let mgr = HostManager::new(cfg, Some(tmp.join("host-config.json")));

        // Attempting to switch to LAN without require_auth=true MUST fail (MS-14)
        let err = mgr
            .switch_bind_mode(SwitchBindModeRequest {
                bind_mode: BindMode::Lan,
                require_auth: Some(false),
                lan_tls_mode: Some(LanTlsMode::None),
                public_https_url: None,
                custom_tls_cert_path: None,
                custom_tls_key_path: None,
                restart_if_running: Some(false),
            })
            .expect_err("LAN bind without auth must fail");
        assert!(err.contains("MS-14"));

        // Direct save_config with BindMode::Lan + require_auth=false also MUST fail
        let mut bad_cfg = mgr.get_config().unwrap();
        bad_cfg.bind_mode = BindMode::Lan;
        bad_cfg.require_auth = false;
        bad_cfg.security_preset = "medium".to_string();
        assert!(mgr.save_config(bad_cfg).is_err());

        // Switching to LAN with require_auth=true succeeds and flags plain HTTP on LAN
        let lan_http_status = mgr
            .switch_bind_mode(SwitchBindModeRequest {
                bind_mode: BindMode::Lan,
                require_auth: Some(true),
                lan_tls_mode: Some(LanTlsMode::None),
                public_https_url: None,
                custom_tls_cert_path: None,
                custom_tls_key_path: None,
                restart_if_running: Some(false),
            })
            .expect("LAN bind with auth enabled");
        assert_eq!(lan_http_status.bind_mode, BindMode::Lan);
        assert_eq!(lan_http_status.bind_host, "0.0.0.0");
        assert!(lan_http_status.require_auth);
        assert_eq!(lan_http_status.security_preset, "medium");
        assert_eq!(
            lan_http_status.lan_status.https_status,
            LanHttpsStatus::InsecureLanHttp
        );
        assert!(!lan_http_status.lan_status.pwa_and_webauthn_ready);
        assert!(!lan_http_status.lan_status.warnings.is_empty());

        // Enabling Caddy Local CA + https:// URL marks HTTPS-on-LAN verified & PWA/WebAuthn ready
        let lan_https_status = mgr
            .switch_bind_mode(SwitchBindModeRequest {
                bind_mode: BindMode::Lan,
                require_auth: Some(true),
                lan_tls_mode: Some(LanTlsMode::CaddyLocalCa),
                public_https_url: Some("https://yesson.local".to_string()),
                custom_tls_cert_path: None,
                custom_tls_key_path: None,
                restart_if_running: Some(false),
            })
            .expect("LAN bind with Caddy Local CA HTTPS");
        assert_eq!(
            lan_https_status.lan_status.https_status,
            LanHttpsStatus::HttpsVerified
        );
        assert!(lan_https_status.lan_status.pwa_and_webauthn_ready);
        assert_eq!(
            lan_https_status.lan_status.primary_url,
            "https://yesson.local"
        );
        assert!(lan_https_status.lan_status.warnings.is_empty());

        // Switching back to LocalOnly restores 127.0.0.1 and local_only preset
        let local_status = mgr
            .switch_bind_mode(SwitchBindModeRequest {
                bind_mode: BindMode::LocalOnly,
                require_auth: None,
                lan_tls_mode: None,
                public_https_url: None,
                custom_tls_cert_path: None,
                custom_tls_key_path: None,
                restart_if_running: Some(false),
            })
            .expect("switch back to LocalOnly");
        assert_eq!(local_status.bind_mode, BindMode::LocalOnly);
        assert_eq!(local_status.bind_host, "127.0.0.1");
        assert_eq!(local_status.security_preset, "local_only");

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn log_redaction_strips_secrets_bearer_tokens_and_pg_passwords() {
        let (msg1, red1) = redact_log_message("Authorization: Bearer tok_secret_abc123 failed");
        assert!(red1);
        assert!(!msg1.contains("tok_secret_abc123"));
        assert!(msg1.contains("Bearer [REDACTED]"));

        let (msg2, red2) = redact_log_message("Connected to postgres://yesson:s3cr3tpw@127.0.0.1:5432/yesson");
        assert!(red2);
        assert!(!msg2.contains("s3cr3tpw"));
        assert!(msg2.contains("postgres://yesson:[REDACTED]@127.0.0.1:5432/yesson"));

        let (msg3, red3) = redact_log_message("HOST_ADMIN_TOKEN=abcdef1234567890 AUTH_SECRET=xyz987");
        assert!(red3);
        assert!(!msg3.contains("abcdef1234567890"));
        assert!(!msg3.contains("xyz987"));
    }

    #[test]
    fn lifecycle_start_log_stream_restart_and_stop_manage_real_processes() {
        let tmp = make_temp_dir("lifecycle");
        let (bin, args) = sleeper_command(30);

        let mut cfg = HostConfig::default_for_data_dir(tmp.to_string_lossy().to_string());
        cfg.crash_recovery.poll_interval_ms = 30;

        let streamed = Arc::new(Mutex::new(Vec::<HostLogEntry>::new()));
        let streamed_clone = Arc::clone(&streamed);

        let mgr = HostManager::new(cfg, Some(tmp.join("host-config.json")));
        mgr.set_test_binaries(TrustedRuntimeBinaries {
            server_bin: Some(PathBuf::from(bin)),
            server_args: args,
            ..TrustedRuntimeBinaries::default()
        });
        mgr.set_event_sinks(
            Some(Arc::new(move |entry| {
                if let Ok(mut list) = streamed_clone.lock() {
                    list.push(entry.clone());
                }
            })),
            None,
        );

        let started = mgr.start().expect("start server child");
        assert_eq!(started.state, HostLifecycleState::Running);
        assert!(started.server.running);
        let first_pid = started.server.pid.expect("pid assigned");

        // Wait briefly for child stdout to stream & verify redaction of AUTH_SECRET=...
        let deadline = Instant::now() + Duration::from_secs(4);
        let mut saw_redacted_line = false;
        while Instant::now() < deadline {
            let logs = mgr
                .get_logs(None, Some(100), Some(HostLogComponent::Server))
                .unwrap();
            if logs
                .iter()
                .any(|l| l.message.contains("yesson-child-ready") && l.redacted && !l.message.contains("supersecretvalue"))
            {
                saw_redacted_line = true;
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }
        assert!(saw_redacted_line, "expected structured redacted stdout log from managed child");
        assert!(
            !streamed.lock().unwrap().is_empty(),
            "expected live log sink to receive streamed entries"
        );

        // Restart spawns a fresh PID
        let restarted = mgr.restart().expect("restart managed process");
        assert_eq!(restarted.state, HostLifecycleState::Running);
        let second_pid = restarted.server.pid.expect("new pid assigned");
        assert_ne!(first_pid, second_pid);

        // Stop cleans up completely and returns to bootstrap-safe stopped state
        let stopped = mgr.stop().expect("stop managed process");
        assert_eq!(stopped.state, HostLifecycleState::Stopped);
        assert!(!stopped.server.running);
        assert!(stopped.bootstrap_mode);

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn crash_recovery_restarts_failed_child_and_enters_crashed_bootstrap_after_limit() {
        let tmp = make_temp_dir("crash-recovery");
        let (bin, args) = fast_crash_command();

        let mut cfg = HostConfig::default_for_data_dir(tmp.to_string_lossy().to_string());
        cfg.crash_recovery = CrashRecoveryPolicy {
            enabled: true,
            max_restart_attempts: 2,
            crash_window_secs: 60,
            base_backoff_ms: 25,
            max_backoff_ms: 100,
            poll_interval_ms: 25,
        };

        let mgr = HostManager::new(cfg, Some(tmp.join("host-config.json")));
        mgr.set_test_binaries(TrustedRuntimeBinaries {
            server_bin: Some(PathBuf::from(bin)),
            server_args: args,
            ..TrustedRuntimeBinaries::default()
        });
        let _ = mgr.start().expect("initial start");

        // Wait for supervisor to attempt 2 restarts and then enter Crashed bootstrap mode
        let deadline = Instant::now() + Duration::from_secs(8);
        let mut final_status = mgr.get_status().unwrap();
        while Instant::now() < deadline {
            final_status = mgr.get_status().unwrap();
            if final_status.state == HostLifecycleState::Crashed {
                break;
            }
            thread::sleep(Duration::from_millis(40));
        }

        assert_eq!(
            final_status.state,
            HostLifecycleState::Crashed,
            "expected supervisor to enter Crashed state after exceeding restart budget"
        );
        assert!(final_status.bootstrap_mode);
        assert_eq!(final_status.server.restart_count, 2);
        assert_eq!(final_status.server.last_exit_code, Some(42));
        assert!(final_status.last_crash_reason.is_some());

        // Ensure supervisor logs recorded both crash-recovery retries and final bootstrap fallback
        let sup_logs = mgr
            .get_logs(None, Some(100), Some(HostLogComponent::Supervisor))
            .unwrap();
        assert!(sup_logs
            .iter()
            .any(|e| e.message.contains("scheduling crash-recovery restart")));
        assert!(sup_logs
            .iter()
            .any(|e| e.message.contains("Crashed bootstrap recovery mode")));

        let _ = mgr.stop();
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn ipc_save_config_rejects_arbitrary_binary_overrides() {
        let tmp = make_temp_dir("ipc-reject-bin");
        let cfg = HostConfig::default_for_data_dir(tmp.to_string_lossy().to_string());
        let mgr = HostManager::new(cfg.clone(), Some(tmp.join("host-config.json")));

        // Valid IPC JSON without any binary override fields succeeds
        let valid_json = serde_json::to_value(&cfg).expect("serialize HostConfig");
        assert!(mgr.save_config_from_ipc(valid_json).is_ok());

        // Attempting to smuggle binaries / serverBin / postgresBin / serverArgs MUST fail
        for forbidden_key in [
            "binaries",
            "serverBin",
            "server_bin",
            "postgresBin",
            "postgres_bin",
            "serverArgs",
            "postgresArgs",
            "pgCtlBin",
            "initdbBin",
        ] {
            let mut malicious = serde_json::to_value(&cfg).expect("serialize HostConfig");
            malicious
                .as_object_mut()
                .unwrap()
                .insert(forbidden_key.to_string(), serde_json::json!("/bin/sh"));
            let err = mgr
                .save_config_from_ipc(malicious)
                .expect_err(&format!("expected rejection for forbidden key '{forbidden_key}'"));
            assert!(
                err.contains("WebView IPC cannot override managed binary"),
                "unexpected error for {forbidden_key}: {err}"
            );
        }

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn validate_trusted_binary_path_enforces_allowlist_and_filenames() {
        let tmp = make_temp_dir("trusted-bin");
        let allowed_dir = tmp.join("trusted");
        let untrusted_dir = tmp.join("untrusted");
        fs::create_dir_all(&allowed_dir).unwrap();
        fs::create_dir_all(&untrusted_dir).unwrap();

        let good_bin = allowed_dir.join("yesson-server");
        let wrong_name_bin = allowed_dir.join("cmd.exe");
        let outside_bin = untrusted_dir.join("yesson-server");
        fs::write(&good_bin, b"stub").unwrap();
        fs::write(&wrong_name_bin, b"stub").unwrap();
        fs::write(&outside_bin, b"stub").unwrap();

        let allowlist = vec![allowed_dir.clone()];
        let allowed_names = &["yesson-server", "yesson-server.exe"];

        assert!(validate_trusted_binary_path(&good_bin, &allowlist, allowed_names).is_ok());
        assert!(validate_trusted_binary_path(&wrong_name_bin, &allowlist, allowed_names).is_err());
        assert!(validate_trusted_binary_path(&outside_bin, &allowlist, allowed_names).is_err());
        assert!(
            validate_trusted_binary_path(Path::new("relative/yesson-server"), &allowlist, allowed_names)
                .is_err()
        );

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn csprng_secrets_are_unique_256bit_hex_with_owner_only_files_and_authenticated_postgres() {
        let s1 = try_generate_high_entropy_secret().expect("CSPRNG secret 1");
        let s2 = try_generate_high_entropy_secret().expect("CSPRNG secret 2");
        assert_eq!(s1.len(), 64);
        assert_eq!(s2.len(), 64);
        assert_ne!(s1, s2);
        assert!(s1.chars().all(|c| c.is_ascii_hexdigit()));
        assert!(s2.chars().all(|c| c.is_ascii_hexdigit()));

        let tmp = make_temp_dir("csprng-secrets");
        let secrets = ensure_data_dir_layout(&tmp).expect("prepare layout with CSPRNG secrets");
        assert_eq!(secrets.auth_secret.len(), 64);
        assert_eq!(secrets.host_admin_token.len(), 64);
        assert_eq!(secrets.postgres_password.len(), 64);
        assert_ne!(secrets.auth_secret, secrets.postgres_password);
        assert!(secrets.postgres_password_file.is_file());

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&secrets.postgres_password_file)
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(mode, 0o600, "secret file must have 0600 permissions");
        }

        // Subsequent load reuses persisted CSPRNG secrets
        let reloaded = ensure_data_dir_layout(&tmp).expect("reload persisted secrets");
        assert_eq!(reloaded.auth_secret, secrets.auth_secret);
        assert_eq!(reloaded.host_admin_token, secrets.host_admin_token);
        assert_eq!(reloaded.postgres_password, secrets.postgres_password);

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn build_server_environment_reconciles_local_only_no_auth_authenticates_pg_and_wires_tls() {
        let tmp = make_temp_dir("server-env");
        let ports = HostPortAllocation {
            server_port: 3001,
            hocuspocus_port: 1234,
            postgres_port: 54329,
            reallocated: Vec::new(),
        };

        // 1. LocalOnly + require_auth: false emits reconciled loopback + YESSON_LOCAL_ONLY=true + authenticated PG URL
        let mut local_cfg = HostConfig::default_for_data_dir(tmp.to_string_lossy().to_string());
        local_cfg.bind_mode = BindMode::LocalOnly;
        local_cfg.require_auth = false;
        let web_dist = tmp.join("web-dist");
        let local_env = build_server_environment(
            &local_cfg,
            &ports,
            "auth_secret_64hex",
            "host_token_64hex",
            "pg_pw_64hex",
            Some(&web_dist),
        );
        assert_eq!(local_env.get("NODE_ENV").map(String::as_str), Some("production"));
        assert_eq!(local_env.get("HOST").map(String::as_str), Some("127.0.0.1"));
        assert_eq!(local_env.get("YESSON_LOCAL_ONLY").map(String::as_str), Some("true"));
        assert_eq!(local_env.get("REQUIRE_AUTH").map(String::as_str), Some("false"));
        assert_eq!(
            local_env.get("DATABASE_URL").map(String::as_str),
            Some("postgres://postgres:pg_pw_64hex@127.0.0.1:54329/yesson")
        );
        assert_eq!(
            local_env.get("WEB_DIST_DIR").map(String::as_str),
            Some(web_dist.to_string_lossy().as_ref())
        );

        // 2. LAN mode defensively forces REQUIRE_AUTH=true and wires custom TLS paths
        let mut lan_cfg = HostConfig::default_for_data_dir(tmp.to_string_lossy().to_string());
        lan_cfg.bind_mode = BindMode::Lan;
        lan_cfg.require_auth = false; // even if caller tries to pass false, env forces true
        lan_cfg.security_preset = "medium".to_string();
        lan_cfg.lan_tls_mode = LanTlsMode::CustomTlsCert;
        lan_cfg.custom_tls_cert_path = Some("/etc/yesson/tls/server.crt".to_string());
        lan_cfg.custom_tls_key_path = Some("/etc/yesson/tls/server.key".to_string());
        let lan_env = build_server_environment(
            &lan_cfg,
            &ports,
            "auth_secret_64hex",
            "host_token_64hex",
            "pg_pw_64hex",
            None,
        );
        assert_eq!(lan_env.get("REQUIRE_AUTH").map(String::as_str), Some("true"));
        assert_eq!(lan_env.get("YESSON_LOCAL_ONLY").map(String::as_str), Some("false"));
        assert_eq!(
            lan_env.get("YESSON_LAN_TLS_MODE").map(String::as_str),
            Some("custom_tls_cert")
        );
        assert_eq!(
            lan_env.get("YESSON_TLS_CERT_PATH").map(String::as_str),
            Some("/etc/yesson/tls/server.crt")
        );
        assert_eq!(
            lan_env.get("YESSON_TLS_KEY_PATH").map(String::as_str),
            Some("/etc/yesson/tls/server.key")
        );

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn windows_folder_picker_prevents_powershell_smart_quote_breakout() {
        // Malicious path containing Unicode smart quotes U+2018..U+201B, ASCII ', and command injection
        let payload = "C:\\Data\\\u{2018}; Start-Process calc.exe; \u{2019}\u{201A}\u{201B}'$(whoami)";
        let (args, env_pairs) = build_windows_picker_args_and_env(Some(payload));

        // Script argument must be completely static and NEVER contain any part of the user path
        let script_arg = args.last().expect("powershell script arg");
        assert_eq!(script_arg, WINDOWS_FOLDER_PICKER_SCRIPT);
        assert!(!script_arg.contains("calc.exe"));
        assert!(!script_arg.contains("whoami"));
        assert!(!script_arg.contains('\u{2018}'));
        assert!(!script_arg.contains('\u{2019}'));
        assert!(script_arg.contains("$env:YESSON_INITIAL_DATA_DIR"));
        assert!(script_arg.contains("-LiteralPath"));

        // Path is passed strictly via child environment variable
        assert_eq!(
            env_pairs,
            vec![("YESSON_INITIAL_DATA_DIR".to_string(), payload.to_string())]
        );
    }

    #[test]
    fn log_redaction_replaces_all_multiple_secret_matches_on_same_line() {
        let line = "Bearer tok_first_111 and bearer tok_second_222 | AUTH_SECRET=sec1 AUTH_SECRET=sec2 | HOST_ADMIN_TOKEN=hat1 HOST_ADMIN_TOKEN=hat2 | POSTGRES_PASSWORD=pgpw1 PGPASSWORD=pgpw2 | postgres://u1:pw_one@127.0.0.1:5432/db1 postgresql://u2:pw_two@127.0.0.1:5432/db2";
        let (clean, redacted) = redact_log_message(line);
        assert!(redacted);
        for secret in [
            "tok_first_111",
            "tok_second_222",
            "sec1",
            "sec2",
            "hat1",
            "hat2",
            "pgpw1",
            "pgpw2",
            "pw_one",
            "pw_two",
        ] {
            assert!(
                !clean.contains(secret),
                "expected secret '{secret}' to be globally redacted in: {clean}"
            );
        }
        assert!(clean.contains("postgres://u1:[REDACTED]@127.0.0.1:5432/db1"));
        assert!(clean.contains("postgresql://u2:[REDACTED]@127.0.0.1:5432/db2"));
    }

    #[test]
    fn graceful_postgres_shutdown_invokes_pg_ctl_stop_fast_before_fallback_kill() {
        let tmp = make_temp_dir("pg-graceful-stop");
        let pgdata = tmp.join("postgres");
        fs::create_dir_all(&pgdata).unwrap();
        let marker = tmp.join("pg_ctl_args.txt");

        // 1. Spawn a child that exits cleanly when stop-flag file is created by stub pg_ctl
        let stop_flag = tmp.join("stop.signal");

        #[cfg(target_os = "windows")]
        let (child_cmd, pg_ctl_stub) = {
            let child = Command::new("powershell")
                .args([
                    "-NoProfile",
                    "-Command",
                    &format!(
                        "while (-not (Test-Path -LiteralPath '{}')) {{ Start-Sleep -Milliseconds 30 }}",
                        stop_flag.display()
                    ),
                ])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .expect("spawn dummy postgres");

            let stub = tmp.join("pg_ctl_stub.cmd");
            fs::write(
                &stub,
                format!(
                    "@echo off\r\necho %* > \"{}\"\r\necho stop > \"{}\"\r\n",
                    marker.display(),
                    stop_flag.display()
                ),
            )
            .unwrap();
            (child, stub)
        };

        #[cfg(not(target_os = "windows"))]
        let (child_cmd, pg_ctl_stub) = {
            use std::os::unix::fs::PermissionsExt;
            let child = Command::new("sh")
                .args([
                    "-c",
                    &format!("while [ ! -f '{}' ]; do sleep 0.03; done", stop_flag.display()),
                ])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .expect("spawn dummy postgres");

            let stub = tmp.join("pg_ctl_stub.sh");
            fs::write(
                &stub,
                format!(
                    "#!/bin/sh\necho \"$*\" > '{}'\ntouch '{}'\n",
                    marker.display(),
                    stop_flag.display()
                ),
            )
            .unwrap();
            fs::set_permissions(&stub, fs::Permissions::from_mode(0o755)).unwrap();
            (child, stub)
        };

        let mut slot = ManagedProcessSlot::new("postgres");
        slot.pid = Some(child_cmd.id());
        slot.child = Some(child_cmd);

        let graceful = HostManager::graceful_stop_postgres(
            &mut slot,
            Some(&pg_ctl_stub),
            &pgdata,
            Duration::from_secs(4),
        );
        assert!(graceful, "expected graceful shutdown via pg_ctl -m fast stop");
        assert!(slot.child.is_none());
        assert!(slot.pid.is_none());

        let recorded_args = fs::read_to_string(&marker).expect("pg_ctl args recorded");
        assert!(recorded_args.contains("-m fast"), "recorded args: {recorded_args}");
        assert!(recorded_args.contains("stop"), "recorded args: {recorded_args}");

        // 2. Fallback kill cleans up a hung process that ignores graceful stop
        let (hung_bin, hung_args) = sleeper_command(30);
        let hung_child = Command::new(&hung_bin)
            .args(&hung_args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn hung child");
        let mut hung_slot = ManagedProcessSlot::new("postgres");
        hung_slot.pid = Some(hung_child.id());
        hung_slot.child = Some(hung_child);

        let was_graceful = HostManager::graceful_stop_postgres(
            &mut hung_slot,
            None,
            &pgdata,
            Duration::from_millis(120),
        );
        assert!(!was_graceful, "expected fallback kill after grace timeout");
        assert!(hung_slot.child.is_none());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn resolve_trusted_binaries_prioritizes_resources_local_host_and_detects_pgvector() {
        let tmp = make_temp_dir("staged-local-host");
        let res_dir = tmp.join("app-resources");
        let local_host = res_dir.join("resources").join("local-host");
        let pg_bin_dir = local_host.join("postgres").join("bin");
        let pg_ext_dir = local_host.join("postgres").join("share").join("extension");
        let node_dir = local_host.join("node");
        let server_dist_dir = local_host.join("server").join("dist");
        let web_dist_dir = local_host.join("web-dist");

        fs::create_dir_all(&pg_bin_dir).unwrap();
        fs::create_dir_all(&pg_ext_dir).unwrap();
        fs::create_dir_all(&node_dir).unwrap();
        fs::create_dir_all(&server_dist_dir).unwrap();
        fs::create_dir_all(&web_dist_dir).unwrap();

        #[cfg(target_os = "windows")]
        let (pg_name, pg_ctl_name, initdb_name, node_name) =
            ("postgres.exe", "pg_ctl.exe", "initdb.exe", "node.exe");
        #[cfg(not(target_os = "windows"))]
        let (pg_name, pg_ctl_name, initdb_name, node_name) =
            ("postgres", "pg_ctl", "initdb", "node");

        fs::write(pg_bin_dir.join(pg_name), b"stub-pg").unwrap();
        fs::write(pg_bin_dir.join(pg_ctl_name), b"stub-pgctl").unwrap();
        fs::write(pg_bin_dir.join(initdb_name), b"stub-initdb").unwrap();
        fs::write(pg_ext_dir.join("vector.control"), b"default_version = '0.8.0'").unwrap();
        fs::write(node_dir.join(node_name), b"stub-node").unwrap();
        fs::write(server_dist_dir.join("index.js"), b"console.log('ok');").unwrap();

        let resolved = resolve_trusted_binaries(None, Some(&res_dir));
        assert!(resolved.postgres_bin.is_some());
        assert!(resolved.pg_ctl_bin.is_some());
        assert!(resolved.initdb_bin.is_some());
        assert!(resolved.server_bin.is_some());
        assert_eq!(resolved.server_args.len(), 1);
        assert!(resolved.server_args[0].ends_with("index.js"));
        assert!(resolved.web_dist_dir.is_some());
        assert!(is_pgvector_bundled_for_postgres(resolved.postgres_bin.as_deref()));

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn get_local_db_info_reports_loopback_details_and_never_leaks_secrets() {
        let tmp = make_temp_dir("local-db-info");
        let secrets = ensure_data_dir_layout(&tmp).expect("seed secrets");
        let cfg = HostConfig::default_for_data_dir(tmp.to_string_lossy().to_string());
        let mgr = HostManager::new(cfg, Some(tmp.join("host-config.json")));

        let info = mgr.get_local_db_info().expect("local db info");
        assert!(!info.running);
        assert_eq!(info.postgres_host, "127.0.0.1");
        assert_eq!(info.postgres_port, DEFAULT_POSTGRES_PORT);
        assert_eq!(info.database_name, "yesson");
        assert_eq!(info.postgres_user, "postgres");
        assert_eq!(info.server_url, format!("http://127.0.0.1:{DEFAULT_SERVER_PORT}"));
        assert!(!info.runtime_staged);

        // Verify MCP JSON parses cleanly and contains zero leaked secret values
        let mcp_val: serde_json::Value =
            serde_json::from_str(&info.mcp_stdio_config_json).expect("valid MCP JSON");
        assert_eq!(
            mcp_val["mcpServers"]["yesson-local"]["env"]["YESSON_API_URL"],
            serde_json::json!(format!("http://127.0.0.1:{DEFAULT_SERVER_PORT}"))
        );

        let serialized = serde_json::to_string(&info).expect("serialize LocalDbInfo");
        assert!(!serialized.contains(&secrets.auth_secret));
        assert!(!serialized.contains(&secrets.host_admin_token));
        assert!(!serialized.contains(&secrets.postgres_password));

        let _ = fs::remove_dir_all(&tmp);
    }
}
