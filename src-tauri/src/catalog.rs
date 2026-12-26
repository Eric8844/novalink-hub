use crate::{lumen_next, scanner};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

pub const THREADS: usize = 512;
const EVENT: &str = "catalog://progress";
const DEFAULT_SERVERS: [&str; 2] = ["http://192.168.0.100:3210", "https://novalink.de5.net"];

fn default_true() -> bool {
    true
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CatalogItem {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub tagline: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub badge: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub download_url: String,
    #[serde(default)]
    pub filename: String,
    #[serde(default)]
    pub size_bytes: u64,
    #[serde(default)]
    pub repo: String,
    #[serde(default)]
    pub homepage: String,
    #[serde(rename = "match", default)]
    pub match_names: Vec<String>,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub installed: bool,
    #[serde(default)]
    pub installed_version: String,
    #[serde(default)]
    pub install_path: String,
    #[serde(default)]
    pub update_available: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct CatalogResponse {
    pub items: Vec<CatalogItem>,
    pub source: String,
    pub fetched_at: u64,
}

#[derive(Clone, Debug, Serialize)]
pub struct CatalogProgress {
    pub id: String,
    pub name: String,
    pub percent: f64,
    pub done: u64,
    pub total: u64,
    pub speed: f64,
    pub eta: u64,
    pub threads: usize,
    pub state: String,
    pub message: String,
}

struct Cache {
    items: Vec<CatalogItem>,
    source: String,
    fetched_at: u64,
}

impl Cache {
    const fn new() -> Self {
        Self {
            items: Vec::new(),
            source: String::new(),
            fetched_at: 0,
        }
    }
}

static CACHE: Mutex<Cache> = Mutex::new(Cache::new());
static BUSY: AtomicBool = AtomicBool::new(false);

struct BusyGuard;

impl Drop for BusyGuard {
    fn drop(&mut self) {
        BUSY.store(false, Ordering::SeqCst);
    }
}

fn now_ts() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn server_candidates(dir: &Path) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    if let Ok(v) = std::env::var("NOVALINK_HUB_SERVER") {
        for part in v.split(',') {
            let p = part.trim().trim_end_matches('/');
            if !p.is_empty() {
                out.push(p.to_string());
            }
        }
    }
    if let Ok(txt) = std::fs::read_to_string(dir.join("hub.json")) {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&txt) {
            if let Some(s) = v.get("server_url").and_then(|x| x.as_str()) {
                let s = s.trim().trim_end_matches('/');
                if !s.is_empty() {
                    out.push(s.to_string());
                }
            }
        }
    }
    for d in DEFAULT_SERVERS {
        out.push(d.to_string());
    }
    let mut seen = std::collections::HashSet::new();
    out.retain(|u| seen.insert(u.clone()));
    out
}

fn client() -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .user_agent(format!("NovaLink-Hub/{}", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(4))
        .timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::limited(8))
        .pool_max_idle_per_host(64);
    #[cfg(windows)]
    {
        builder = builder.use_native_tls();
    }
    builder.build().map_err(|e| e.to_string())
}

fn download_client() -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .user_agent(format!("NovaLink-Hub/{}", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::limited(8))
        .pool_max_idle_per_host(THREADS + 64)
        .pool_idle_timeout(Duration::from_secs(120))
        .tcp_nodelay(true);
    #[cfg(windows)]
    {
        builder = builder.use_native_tls();
    }
    builder.build().map_err(|e| e.to_string())
}

fn enrich(items: &mut [CatalogItem], scanned: &[scanner::ScanCandidate]) {
    let exe = std::env::current_exe()
        .map(|p| p.display().to_string())
        .unwrap_or_default();
    for it in items.iter_mut() {
        let mut found: Option<&scanner::ScanCandidate> = None;
        for m in &it.match_names {
            let ml = m.trim().to_lowercase();
            if ml.is_empty() {
                continue;
            }
            if let Some(c) = scanned
                .iter()
                .find(|c| c.name.trim().to_lowercase() == ml)
            {
                found = Some(c);
                break;
            }
        }
        if found.is_none() {
            let nl = it.name.trim().to_lowercase();
            if let Some(c) = scanned
                .iter()
                .find(|c| c.name.trim().to_lowercase() == nl)
            {
                found = Some(c);
            }
        }
        if let Some(c) = found {
            it.installed = true;
            it.installed_version = c.version.clone().unwrap_or_default();
            it.install_path = c.exe.clone();
        } else if it.id == "hub" || it.name.eq_ignore_ascii_case("NovaLink Hub") {
            it.installed = true;
            it.installed_version = env!("CARGO_PKG_VERSION").to_string();
            it.install_path = exe.clone();
        }
        it.update_available = it.installed
            && !it.installed_version.is_empty()
            && lumen_next::is_newer(&it.version, &it.installed_version);
    }
}

pub async fn list(dir: PathBuf) -> Result<CatalogResponse, String> {
    let client = client()?;
    let candidates = server_candidates(&dir);
    for base in &candidates {
        let url = format!("{base}/api/software/list");
        let attempt = tokio::time::timeout(Duration::from_secs(6), client.get(&url).send()).await;
        let Ok(Ok(res)) = attempt else { continue };
        if !res.status().is_success() {
            continue;
        }
        let Ok(v) = res.json::<serde_json::Value>().await else {
            continue;
        };
        if v.get("ok").and_then(|x| x.as_bool()) != Some(true) {
            continue;
        }
        let items_val = v
            .get("items")
            .cloned()
            .unwrap_or(serde_json::Value::Array(Vec::new()));
        let mut items: Vec<CatalogItem> = serde_json::from_value(items_val).unwrap_or_default();
        items.retain(|it| it.enabled && !it.id.is_empty());
        let scanned = tokio::task::spawn_blocking(scanner::scan_installed)
            .await
            .unwrap_or_default();
        enrich(&mut items, &scanned);
        let fetched_at = now_ts();
        {
            let mut cache = CACHE.lock().unwrap();
            cache.items = items.clone();
            cache.source = base.clone();
            cache.fetched_at = fetched_at;
        }
        return Ok(CatalogResponse {
            items,
            source: base.clone(),
            fetched_at,
        });
    }
    Err("暂时连不上 NovaLink 服务器，请检查网络后重试。".to_string())
}

fn emit(app: &AppHandle, p: &CatalogProgress) {
    let _ = app.emit(EVENT, p.clone());
}

fn read_token(dir: &Path) -> Option<String> {
    for key in ["NOVALINK_GH_TOKEN", "GITHUB_TOKEN"] {
        if let Ok(v) = std::env::var(key) {
            let v = v.trim().to_string();
            if !v.is_empty() {
                return Some(v);
            }
        }
    }
    if let Ok(v) = std::fs::read_to_string(dir.join("gh.token")) {
        let v = v.trim().trim_start_matches("oauth2:").trim().to_string();
        if !v.is_empty() {
            return Some(v);
        }
    }
    git_credential_token()
}

fn git_credential_token() -> Option<String> {
    use std::io::Write;
    use std::process::{Command, Stdio};
    let mut child = Command::new("git")
        .args(["credential", "fill"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    child
        .stdin
        .as_mut()?
        .write_all(b"protocol=https\nhost=github.com\n\n")
        .ok()?;
    let out = child.wait_with_output().ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    for line in text.lines() {
        if let Some(p) = line.strip_prefix("password=") {
            let p = p.trim();
            if !p.is_empty() {
                return Some(p.to_string());
            }
        }
    }
    None
}

struct GhTarget {
    owner: String,
    repo: String,
    tag: String,
    asset: String,
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push(h * 16 + l);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn parse_github_release(url: &str) -> Option<GhTarget> {
    let u = url.split('?').next().unwrap_or(url);
    let rest = u.strip_prefix("https://github.com/")?;
    let parts: Vec<&str> = rest.split('/').collect();
    if parts.len() < 6 || parts[2] != "releases" || parts[3] != "download" {
        return None;
    }
    Some(GhTarget {
        owner: parts[0].to_string(),
        repo: parts[1].to_string(),
        tag: parts[4].to_string(),
        asset: percent_decode(&parts[5..].join("/")),
    })
}

async fn resolve_url(url: &str, token: Option<&str>) -> Result<String, String> {
    let Some(gh) = parse_github_release(url) else {
        return Ok(url.to_string());
    };
    let mut builder = reqwest::Client::builder()
        .user_agent(format!("NovaLink-Hub/{}", env!("CARGO_PKG_VERSION")))
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none());
    #[cfg(windows)]
    {
        builder = builder.use_native_tls();
    }
    let api_client = builder.build().map_err(|e| e.to_string())?;
    let api = format!(
        "https://api.github.com/repos/{}/{}/releases/tags/{}",
        gh.owner, gh.repo, gh.tag
    );
    let mut req = api_client
        .get(&api)
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28");
    if let Some(t) = token {
        req = req.header("Authorization", format!("Bearer {t}"));
    }
    let res = req
        .send()
        .await
        .map_err(|e| format!("连接 GitHub 失败：{e}"))?;
    let status = res.status();
    if status.as_u16() == 404 || status.as_u16() == 401 || status.as_u16() == 403 {
        if token.is_none() {
            return Ok(url.to_string());
        }
        return Err(format!(
            "GitHub 返回 HTTP {}，发布或资源可能已经变化。",
            status.as_u16()
        ));
    }
    if !status.is_success() {
        return Ok(url.to_string());
    }
    let v: serde_json::Value = res
        .json()
        .await
        .map_err(|e| format!("读取 GitHub 发布信息失败：{e}"))?;
    let asset = v
        .get("assets")
        .and_then(|a| a.as_array())
        .and_then(|arr| {
            arr.iter().find(|a| {
                let n = a.get("name").and_then(|x| x.as_str()).unwrap_or("");
                let b = a
                    .get("browser_download_url")
                    .and_then(|x| x.as_str())
                    .unwrap_or("");
                n == gh.asset || b == url
            })
        });
    let Some(asset) = asset else {
        return Err("GitHub 的这个版本里找不到安装包文件。".to_string());
    };
    let Some(id) = asset.get("id").and_then(|x| x.as_u64()) else {
        return Err("GitHub 返回的资源缺少编号。".to_string());
    };
    let api_asset = format!(
        "https://api.github.com/repos/{}/{}/releases/assets/{}",
        gh.owner, gh.repo, id
    );
    let mut req = api_client
        .get(&api_asset)
        .header("Accept", "application/octet-stream");
    if let Some(t) = token {
        req = req.header("Authorization", format!("Bearer {t}"));
    }
    let res = req
        .send()
        .await
        .map_err(|e| format!("连接 GitHub 下载服务失败：{e}"))?;
    let status = res.status();
    if status.is_redirection() {
        if let Some(loc) = res.headers().get("location").and_then(|v| v.to_str().ok()) {
            return Ok(loc.to_string());
        }
        return Err("GitHub 没有返回下载地址。".to_string());
    }
    if status.is_success() {
        return Ok(url.to_string());
    }
    Err(format!(
        "GitHub 返回 HTTP {}，没有拿到下载地址。",
        status.as_u16()
    ))
}

fn safe_filename(raw: &str) -> String {
    let base = raw.rsplit(['/', '\\']).next().unwrap_or(raw).trim();
    let mut out = String::new();
    for ch in base.chars() {
        if ch.is_control() || matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
            out.push('_');
        } else {
            out.push(ch);
        }
    }
    let out = out.trim_matches(|c: char| c == '.' || c == ' ').to_string();
    if out.is_empty() {
        "installer.exe".to_string()
    } else {
        out
    }
}

fn filename_from_url(url: &str) -> String {
    let no_query = url.split('?').next().unwrap_or(url);
    let last = no_query.rsplit('/').next().unwrap_or("");
    safe_filename(&percent_decode(last))
}

fn plan_chunks(total: u64, parts: usize) -> Vec<(u64, u64)> {
    if total == 0 || parts == 0 {
        return Vec::new();
    }
    let n = (parts as u64).min(total).max(1);
    let size = total / n;
    let rem = total % n;
    let mut out = Vec::with_capacity(n as usize);
    let mut start = 0u64;
    for i in 0..n {
        let len = size + if i < rem { 1 } else { 0 };
        out.push((start, start + len - 1));
        start += len;
    }
    out
}

fn total_from_content_range(value: &str) -> Option<u64> {
    value.rsplit('/').next()?.trim().parse::<u64>().ok()
}

async fn fetch_chunk(
    client: &reqwest::Client,
    url: &str,
    start: u64,
    end: u64,
    part: &Path,
    done: &AtomicU64,
) -> Result<(), String> {
    use tokio::io::{AsyncSeekExt, AsyncWriteExt};
    let expected = end - start + 1;
    let res = client
        .get(url)
        .header("Range", format!("bytes={start}-{end}"))
        .timeout(Duration::from_secs(60))
        .send()
        .await
        .map_err(|e| format!("分片请求失败：{e}"))?;
    if res.status().as_u16() != 206 {
        return Err(format!("分片返回 HTTP {}", res.status().as_u16()));
    }
    let mut file = tokio::fs::OpenOptions::new()
        .write(true)
        .open(part)
        .await
        .map_err(|e| e.to_string())?;
    file.seek(std::io::SeekFrom::Start(start))
        .await
        .map_err(|e| e.to_string())?;
    let mut stream = res.bytes_stream();
    let mut got = 0u64;
    while let Some(item) = stream.next().await {
        match item {
            Ok(bytes) => {
                if let Err(e) = file.write_all(&bytes).await {
                    done.fetch_sub(got, Ordering::Relaxed);
                    return Err(e.to_string());
                }
                got += bytes.len() as u64;
                done.fetch_add(bytes.len() as u64, Ordering::Relaxed);
            }
            Err(e) => {
                done.fetch_sub(got, Ordering::Relaxed);
                return Err(format!("下载中断：{e}"));
            }
        }
    }
    if let Err(e) = file.flush().await {
        done.fetch_sub(got, Ordering::Relaxed);
        return Err(e.to_string());
    }
    if got != expected {
        done.fetch_sub(got, Ordering::Relaxed);
        return Err(format!("分片长度不对：{got}/{expected}"));
    }
    Ok(())
}

async fn download_single(
    client: &reqwest::Client,
    url: &str,
    part: &Path,
    done: &AtomicU64,
) -> Result<u64, String> {
    use tokio::io::AsyncWriteExt;
    let res = client
        .get(url)
        .timeout(Duration::from_secs(900))
        .send()
        .await
        .map_err(|e| format!("下载连接失败：{e}"))?;
    let status = res.status();
    if !status.is_success() {
        return Err(friendly_status(status.as_u16()));
    }
    let mut file = tokio::fs::File::create(part)
        .await
        .map_err(|e| e.to_string())?;
    let mut stream = res.bytes_stream();
    let mut got = 0u64;
    while let Some(item) = stream.next().await {
        let bytes = item.map_err(|e| format!("下载中断：{e}"))?;
        file.write_all(&bytes).await.map_err(|e| e.to_string())?;
        got += bytes.len() as u64;
        done.fetch_add(bytes.len() as u64, Ordering::Relaxed);
    }
    file.flush().await.map_err(|e| e.to_string())?;
    Ok(got)
}

fn friendly_status(code: u16) -> String {
    match code {
        404 | 410 => "安装包已经不在原来的位置了，可能刚发布了新版本。".to_string(),
        401 | 403 => "没有权限下载这个安装包（私有仓库需要这台电脑上有可用的 GitHub 令牌）。".to_string(),
        429 => "下载太频繁被限流了，稍等一会儿再试。".to_string(),
        _ => format!("下载服务返回 HTTP {code}，暂时下载不了。"),
    }
}

fn spawn_reporter(
    app: AppHandle,
    id: String,
    name: String,
    total: u64,
    threads: usize,
    done: Arc<AtomicU64>,
    stop: Arc<AtomicBool>,
) {
    tokio::spawn(async move {
        let mut last = Instant::now();
        let mut last_done = 0u64;
        let mut ema = 0f64;
        loop {
            tokio::time::sleep(Duration::from_millis(200)).await;
            if stop.load(Ordering::Relaxed) {
                break;
            }
            let d = done.load(Ordering::Relaxed);
            let now = Instant::now();
            let dt = now.duration_since(last).as_secs_f64();
            let inst = if dt > 0.0 {
                (d.saturating_sub(last_done)) as f64 / dt
            } else {
                0.0
            };
            ema = if ema <= 0.0 {
                inst
            } else {
                ema * 0.6 + inst * 0.4
            };
            last = now;
            last_done = d;
            let percent = if total > 0 {
                (d as f64 / total as f64 * 100.0).min(100.0)
            } else {
                0.0
            };
            let eta = if ema > 1.0 && total > d {
                ((total - d) as f64 / ema) as u64
            } else {
                0
            };
            emit(
                &app,
                &CatalogProgress {
                    id: id.clone(),
                    name: name.clone(),
                    percent,
                    done: d,
                    total,
                    speed: ema,
                    eta,
                    threads,
                    state: "downloading".to_string(),
                    message: String::new(),
                },
            );
        }
    });
}

#[tauri::command]
pub async fn catalog_list(dir: tauri::State<'_, crate::Hub>) -> Result<CatalogResponse, String> {
    list(dir.dir.clone()).await
}

#[tauri::command]
pub async fn catalog_download(
    app: AppHandle,
    dir: tauri::State<'_, crate::Hub>,
    id: String,
) -> Result<String, String> {
    if BUSY.swap(true, Ordering::SeqCst) {
        return Err("正在下载另一款软件，等它装完再试。".to_string());
    }
    let _guard = BusyGuard;
    let data_dir = dir.dir.clone();
    let item = {
        let cache = CACHE.lock().unwrap();
        cache.items.iter().find(|i| i.id == id).cloned()
    };
    let Some(item) = item else {
        return Err("软件名单已经更新，请刷新后再试。".to_string());
    };
    let name = if item.name.is_empty() {
        id.clone()
    } else {
        item.name.clone()
    };
    let base_progress = CatalogProgress {
        id: id.clone(),
        name: name.clone(),
        percent: 0.0,
        done: 0,
        total: 0,
        speed: 0.0,
        eta: 0,
        threads: 0,
        state: "resolving".to_string(),
        message: "正在准备下载…".to_string(),
    };
    emit(&app, &base_progress);

    let raw_url = item.download_url.trim().to_string();
    let url = if raw_url.starts_with("http://") || raw_url.starts_with("https://") {
        raw_url
    } else if raw_url.starts_with('/') {
        let source = CACHE.lock().unwrap().source.clone();
        format!("{source}{raw_url}")
    } else {
        return Err("这个软件还没有配置下载链接。".to_string());
    };

    let dir_path = data_dir.join("downloads");
    tokio::fs::create_dir_all(&dir_path)
        .await
        .map_err(|e| format!("无法创建下载目录：{e}"))?;
    let mut filename = item.filename.trim().to_string();
    if filename.is_empty() {
        filename = filename_from_url(&url);
        if !filename.contains('.') {
            filename = format!("{}-{}.exe", safe_filename(&id), item.version);
        }
    }
    let filename = safe_filename(&filename);
    let target = dir_path.join(&filename);
    if let Ok(meta) = tokio::fs::metadata(&target).await {
        let len = meta.len();
        if len > 0 && (item.size_bytes == 0 || len == item.size_bytes) {
            emit(
                &app,
                &CatalogProgress {
                    id: id.clone(),
                    name: name.clone(),
                    percent: 100.0,
                    done: len,
                    total: len,
                    speed: 0.0,
                    eta: 0,
                    threads: 0,
                    state: "done".to_string(),
                    message: "安装包已经下载好了".to_string(),
                },
            );
            return Ok(target.display().to_string());
        }
    }

    let token = read_token(&data_dir);
    let final_url = resolve_url(&url, token.as_deref()).await?;
    let dclient = download_client()?;

    let probe = dclient
        .get(&final_url)
        .header("Range", "bytes=0-0")
        .timeout(Duration::from_secs(30))
        .send()
        .await
        .map_err(|e| format!("下载地址连不上：{e}"))?;
    let status = probe.status();
    if status.as_u16() != 206 && status.as_u16() != 200 {
        return Err(friendly_status(status.as_u16()));
    }
    let supports_range = status.as_u16() == 206;
    let total = if supports_range {
        probe
            .headers()
            .get("content-range")
            .and_then(|v| v.to_str().ok())
            .and_then(total_from_content_range)
            .unwrap_or(0)
    } else {
        probe
            .headers()
            .get("content-length")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.trim().parse::<u64>().ok())
            .unwrap_or(0)
    };
    drop(probe);

    let mut os = target.as_os_str().to_os_string();
    os.push(".part");
    let part = PathBuf::from(os);
    let _ = tokio::fs::remove_file(&part).await;
    let done = Arc::new(AtomicU64::new(0));
    let stop = Arc::new(AtomicBool::new(false));

    let mut used_threads = 1usize;
    let mut failure: Option<String> = None;

    if supports_range && total > 0 {
        let chunks = plan_chunks(total, THREADS);
        used_threads = chunks.len();
        let file = tokio::fs::File::create(&part)
            .await
            .map_err(|e| format!("无法创建临时文件：{e}"))?;
        file.set_len(total).await.map_err(|e| e.to_string())?;
        drop(file);
        spawn_reporter(
            app.clone(),
            id.clone(),
            name.clone(),
            total,
            used_threads,
            done.clone(),
            stop.clone(),
        );
        let mut set = tokio::task::JoinSet::new();
        for (start, end) in chunks {
            let client = dclient.clone();
            let url = final_url.clone();
            let part = part.clone();
            let done = done.clone();
            set.spawn(async move {
                let mut last_err = String::from("分片下载失败");
                for attempt in 0..4u64 {
                    match fetch_chunk(&client, &url, start, end, &part, &done).await {
                        Ok(()) => return Ok(()),
                        Err(e) => {
                            last_err = e;
                            if attempt < 3 {
                                tokio::time::sleep(Duration::from_millis(250 * (attempt + 1))).await;
                            }
                        }
                    }
                }
                Err(last_err)
            });
        }
        let mut first_err: Option<String> = None;
        while let Some(joined) = set.join_next().await {
            match joined {
                Ok(Ok(())) => {}
                Ok(Err(e)) => {
                    if first_err.is_none() {
                        first_err = Some(e);
                        set.abort_all();
                    }
                }
                Err(e) => {
                    if first_err.is_none() {
                        first_err = Some(e.to_string());
                        set.abort_all();
                    }
                }
            }
        }
        stop.store(true, Ordering::Relaxed);
        if let Some(e) = first_err {
            failure = Some(e);
        }
    }

    if failure.is_some() || !(supports_range && total > 0) {
        // 多线程被对端拒绝或服务不支持 Range：退回单连接，保证一定能下完。
        stop.store(true, Ordering::Relaxed);
        let _ = tokio::fs::remove_file(&part).await;
        done.store(0, Ordering::Relaxed);
        used_threads = 1;
        let stop2 = Arc::new(AtomicBool::new(false));
        if total > 0 {
            spawn_reporter(
                app.clone(),
                id.clone(),
                name.clone(),
                total,
                used_threads,
                done.clone(),
                stop2.clone(),
            );
        }
        let single = download_single(&dclient, &final_url, &part, &done).await;
        stop2.store(true, Ordering::Relaxed);
        match single {
            Ok(_) => {}
            Err(e) => return Err(e),
        }
    }

    if target.exists() {
        let _ = tokio::fs::remove_file(&target).await;
    }
    tokio::fs::rename(&part, &target)
        .await
        .map_err(|e| format!("保存安装包失败：{e}"))?;
    let size = tokio::fs::metadata(&target).await.map(|m| m.len()).unwrap_or(total);
    emit(
        &app,
        &CatalogProgress {
            id: id.clone(),
            name: name.clone(),
            percent: 100.0,
            done: size,
            total: size,
            speed: 0.0,
            eta: 0,
            threads: used_threads,
            state: "done".to_string(),
            message: "下载完成".to_string(),
        },
    );
    Ok(target.display().to_string())
}

#[tauri::command]
pub async fn catalog_install(
    app: AppHandle,
    dir: tauri::State<'_, crate::Hub>,
    id: String,
    path: String,
) -> Result<CatalogResponse, String> {
    let data_dir = dir.dir.clone();
    let item = {
        let cache = CACHE.lock().unwrap();
        cache.items.iter().find(|i| i.id == id).cloned()
    };
    let Some(item) = item else {
        return Err("软件名单已经更新，请刷新后再试。".to_string());
    };
    let installer = PathBuf::from(&path);
    if !installer.is_file() {
        return Err("安装包文件不在了，请重新下载。".to_string());
    }
    let lower = path.to_lowercase();
    if !lower.ends_with(".exe") && !lower.ends_with(".msi") {
        return Err("这个文件不是 Windows 安装程序，无法自动安装。".to_string());
    }
    let name = if item.name.is_empty() {
        id.clone()
    } else {
        item.name.clone()
    };
    emit(
        &app,
        &CatalogProgress {
            id: id.clone(),
            name: name.clone(),
            percent: 100.0,
            done: 0,
            total: 0,
            speed: 0.0,
            eta: 0,
            threads: 0,
            state: "installing".to_string(),
            message: if item.id == "hub" {
                "正在安装更新，Hub 会自动重新启动…".to_string()
            } else {
                "正在安装，请稍等…".to_string()
            },
        },
    );
    let silent = lumen_next::is_nsis(&installer);
    if item.id == "hub" {
        // 自更新：让安装包脱离当前进程，等 Hub 退出后由安装器替换文件。
        let mut command = std::process::Command::new("cmd");
        command.args(["/c", "start", "", "/wait"]).arg(&installer);
        if silent {
            command.arg("/S");
        }
        command
            .spawn()
            .map_err(|e| format!("更新程序没有跑起来：{e}"))?;
        tokio::time::sleep(Duration::from_millis(900)).await;
        app.exit(0);
        return Ok(CatalogResponse {
            items: Vec::new(),
            source: String::new(),
            fetched_at: now_ts(),
        });
    }
    let installer2 = installer.clone();
    let old_version = item.installed_version.clone();
    tokio::task::spawn_blocking(move || lumen_next::launch_installer(&installer2, silent))
        .await
        .map_err(|e| e.to_string())??;
    let mut resp = list(data_dir.clone()).await?;
    for _ in 0..24 {
        let done = match resp.items.iter().find(|i| i.id == id) {
            Some(i) => {
                i.installed
                    && !i.update_available
                    && (!old_version.is_empty() || !i.installed_version.is_empty())
                    && (old_version.is_empty() || i.installed_version != old_version)
            }
            None => true,
        };
        if done {
            break;
        }
        tokio::time::sleep(Duration::from_millis(300)).await;
        resp = list(data_dir.clone()).await?;
    }
    // 安装完成后把程序自动记进软件库（已存在则更新版本号），不用用户再手动扫描导入
    if let Some(installed) = resp.items.iter().find(|i| i.id == id) {
        if installed.installed && !installed.install_path.is_empty() {
            let version = if installed.installed_version.is_empty() {
                installed.version.clone()
            } else {
                installed.installed_version.clone()
            };
            let _ = crate::remember_installed(&dir, &installed.name, &installed.install_path, &version);
        }
    }
    emit(
        &app,
        &CatalogProgress {
            id: id.clone(),
            name,
            percent: 100.0,
            done: 0,
            total: 0,
            speed: 0.0,
            eta: 0,
            threads: 0,
            state: "done".to_string(),
            message: "安装完成".to_string(),
        },
    );
    Ok(resp)
}
