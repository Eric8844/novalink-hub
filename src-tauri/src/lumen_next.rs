//! NovaLink Lumen Next：说明来自 GitHub 仓库，安装包来自 GitHub Releases。
//!
//! 和 `series.rs` 的区别在于「问谁」和「怎么装」：
//! - 清单不是一个 JSON 接口，而是仓库本身（介绍）+ 最新正式发布（安装包）；
//! - 安装包放在 GitHub 的下载节点上，单连接会被限速，所以切成 64 片并行拉；
//! - 下完不停手，直接静默跑 NSIS 安装包，装完回头再确认一次版本。
//!
//! 仓库还没公开时不该让用户看见一片空白或一句 403：`info()` 会带回一句
//! 人能读懂的说明，界面据此把安装按钮禁掉。

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncSeekExt, AsyncWriteExt};

/// 卡片与进度事件共用这个 key，前端据此把两条通道分开
pub const KEY: &str = "lumen-next";
const REPO: &str = "Eric8844/novalink-lumen-next";
const API: &str = "https://api.github.com";
const RAW: &str = "https://raw.githubusercontent.com";

/// 并行连接数。GitHub 的下载节点对单条连接限速，切 64 片能明显拉满带宽。
const THREADS: usize = 64;
/// 清单缓存 10 分钟：GitHub 匿名接口每小时只给 60 次，够用且不至于让新版本等太久。
const CACHE_TTL: Duration = Duration::from_secs(10 * 60);

const PRODUCT: &str = "NovaLink Lumen Next";
const TAGLINE: &str = "Minecraft 启动器 · 版本管理与一键启动";

/* ---------- 对外数据结构 ---------- */

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LumenNextInfo {
    /// 与 series 的 key 区分开，前端一眼能认出这条是 Lumen Next
    pub key: String,
    pub name: String,
    pub tagline: String,
    /// 仓库简介（README 之外的补充，卡片上显示一行）
    pub description: String,
    pub repo: String,
    pub repo_url: String,
    pub branch: String,
    /// 最新版本号，去掉 tag 前面的 v
    pub version: String,
    pub tag: String,
    pub published_at: String,
    pub asset_name: String,
    pub asset_size: u64,
    pub download_url: String,
    /// 发布说明（Markdown 片段，卡片详情里显示）
    pub notes: String,
    pub prerelease: bool,
    /// false 表示仓库/发布取不到，界面显示 reason 并禁用安装
    pub available: bool,
    pub reason: String,
    /// private / network / none：界面据此决定说「未公开」还是「暂时取不到」
    pub reason_kind: String,
    pub token_present: bool,
    pub installed: bool,
    pub installed_version: String,
    pub install_path: String,
    pub update_available: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LumenNextProgress {
    pub key: String,
    pub percent: f64,
    pub done: u64,
    pub total: u64,
    /// 字节/秒，界面自己换算成 MB/s
    pub speed: u64,
    /// 预计还要几秒，0 表示还说不准
    pub eta: u64,
    pub threads: usize,
    /// running / installing / done
    pub state: String,
}

type ProgressFn = Arc<dyn Fn(LumenNextProgress) + Send + Sync>;

/* ---------- 远端缓存 ---------- */

#[derive(Clone)]
struct Remote {
    available: bool,
    reason: String,
    /// 取不到清单的原因分两类，界面上的措辞不一样：
    /// private = 仓库还没公开 / 令牌不够权限；network = 这台机器连不上 GitHub
    reason_kind: String,
    repo_url: String,
    branch: String,
    description: String,
    tag: String,
    version: String,
    published_at: String,
    notes: String,
    prerelease: bool,
    asset_name: String,
    asset_size: u64,
    download_url: String,
}

impl Remote {
    fn blank() -> Self {
        Remote {
            available: true,
            reason: String::new(),
            reason_kind: "none".to_string(),
            repo_url: format!("https://github.com/{}", REPO),
            branch: "main".to_string(),
            description: String::new(),
            tag: String::new(),
            version: String::new(),
            published_at: String::new(),
            notes: String::new(),
            prerelease: false,
            asset_name: String::new(),
            asset_size: 0,
            download_url: String::new(),
        }
    }

    fn unavailable(kind: &str, reason: &str) -> Self {
        let mut remote = Self::blank();
        remote.available = false;
        remote.reason = reason.to_string();
        remote.reason_kind = kind.to_string();
        remote
    }

    /// 仓库在，但还没有放得出安装包的状态
    fn no_release(&mut self) {
        self.reason = "仓库里还没有发布安装包，等作者发布后这里会自动出现。".to_string();
        self.download_url.clear();
        self.asset_name.clear();
        self.asset_size = 0;
    }
}

struct Cache {
    at: Instant,
    repo_etag: Option<String>,
    release_etag: Option<String>,
    remote: Remote,
}

static CACHE: OnceLock<Mutex<Option<Cache>>> = OnceLock::new();
static README: OnceLock<Mutex<Option<(Instant, String)>>> = OnceLock::new();
static DOWNLOADING: AtomicBool = AtomicBool::new(false);

#[derive(Deserialize)]
struct RepoJson {
    #[serde(default)]
    default_branch: String,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    html_url: String,
}

#[derive(Deserialize, Clone)]
struct AssetJson {
    #[serde(default)]
    name: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    browser_download_url: String,
}

#[derive(Deserialize, Clone)]
struct ReleaseJson {
    #[serde(default)]
    tag_name: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    assets: Vec<AssetJson>,
}

/* ---------- 公共工具 ---------- */

fn client() -> Result<reqwest::Client, String> {
    let builder = reqwest::Client::builder()
        .user_agent(format!("NovaLink-Hub/{}", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(10))
        // 下载地址会 302 跳到 GitHub 的下载节点，得跟过去
        .redirect(reqwest::redirect::Policy::limited(8));

    // 用系统证书库校验 TLS：这台机器上做 TLS 拦截的代理/安全软件会在链里塞自己的证书，
    // rustls 只认内置根证书，会一直报「连不上」；换成系统证书库就能正常走过拦截。
    #[cfg(windows)]
    let builder = builder.use_native_tls();

    builder
        .build()
        .map_err(|e| format!("网络组件没有起来：{e}"))
}

/// GitHub 令牌：优先环境变量，其次数据目录里的小文件。
/// 仓库公开时用不上；仓库还是私有的时候，有它就能提前看到说明与安装包。
fn token(dir: &Path) -> Option<String> {
    if let Ok(value) = std::env::var("NOVALINK_GH_TOKEN") {
        let trimmed = value.trim().to_string();
        if !trimmed.is_empty() {
            return Some(trimmed);
        }
    }
    std::fs::read_to_string(dir.join("gh.token"))
        .ok()
        .map(|raw| raw.trim().to_string())
        .filter(|raw| !raw.is_empty())
}

fn authorized(req: reqwest::RequestBuilder, token: Option<&String>) -> reqwest::RequestBuilder {
    match token {
        Some(token) => req.header("Authorization", format!("Bearer {token}")),
        None => req,
    }
}

fn with_etag(req: reqwest::RequestBuilder, etag: Option<&String>) -> reqwest::RequestBuilder {
    match etag {
        Some(etag) => req.header("If-None-Match", etag.clone()),
        None => req,
    }
}

fn etag_of(res: &reqwest::Response) -> Option<String> {
    res.headers()
        .get(reqwest::header::ETAG)
        .and_then(|v| v.to_str().ok())
        .map(|v| v.to_string())
}

fn version_of(tag: &str) -> String {
    tag.trim().trim_start_matches(['v', 'V']).to_string()
}

fn version_parts(value: &str) -> Vec<u64> {
    value
        .trim()
        .trim_start_matches(['v', 'V'])
        .split(|c: char| !c.is_ascii_digit())
        .filter(|part| !part.is_empty())
        .map(|part| part.parse().unwrap_or(0))
        .collect()
}

/// 只在两端都数得出数字时比较，否则保守地当作「不确定」，不提示更新
pub(crate) fn is_newer(latest: &str, installed: &str) -> bool {
    let (a, b) = (version_parts(latest), version_parts(installed));
    if a.is_empty() || b.is_empty() {
        return false;
    }
    for index in 0..a.len().max(b.len()) {
        let left = *a.get(index).unwrap_or(&0);
        let right = *b.get(index).unwrap_or(&0);
        if left != right {
            return left > right;
        }
    }
    false
}

fn pick_asset(assets: &[AssetJson]) -> Option<&AssetJson> {
    assets
        .iter()
        .find(|asset| {
            let name = asset.name.to_lowercase();
            name.ends_with(".exe") && name.contains("setup")
        })
        .or_else(|| assets.iter().find(|a| a.name.to_lowercase().ends_with(".exe")))
        .or_else(|| assets.first())
}

fn safe_name(name: &str) -> String {
    name.rsplit(['/', '\\'])
        .next()
        .filter(|s| !s.is_empty() && !s.contains(':'))
        .unwrap_or("NovaLinkLumenNext-Setup.exe")
        .to_string()
}

/// 小写的 base64 解码器：GitHub contents 接口偶尔只给 base64，
/// 为一行解码拉一个新依赖不划算，标准字母表够用。
fn decode_base64(input: &str) -> Option<String> {
    let mut out: Vec<u8> = Vec::new();
    let mut buf: u32 = 0;
    let mut bits: u32 = 0;
    for byte in input.bytes() {
        let value = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'a'..=b'z' => byte - b'a' + 26,
            b'0'..=b'9' => byte - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' => break,
            b'\n' | b'\r' | b' ' | b'\t' => continue,
            _ => return None,
        } as u32;
        buf = (buf << 6) | value;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
        }
    }
    String::from_utf8(out).ok()
}

/* ---------- 已安装检测 ---------- */

#[derive(Clone, Default)]
struct InstallState {
    installed: bool,
    version: String,
    path: String,
}

#[cfg(windows)]
fn registry_state() -> InstallState {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ};
    use winreg::RegKey;

    let roots: [(isize, &str); 3] = [
        (
            HKEY_CURRENT_USER,
            r"Software\Microsoft\Windows\CurrentVersion\Uninstall",
        ),
        (
            HKEY_LOCAL_MACHINE,
            r"Software\Microsoft\Windows\CurrentVersion\Uninstall",
        ),
        (
            HKEY_LOCAL_MACHINE,
            r"Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall",
        ),
    ];

    let mut found = InstallState::default();
    for (root, sub) in roots {
        let Ok(key) = RegKey::predef(root).open_subkey_with_flags(sub, KEY_READ) else {
            continue;
        };
        for name in key.enum_keys().flatten() {
            let Ok(entry) = key.open_subkey_with_flags(&name, KEY_READ) else {
                continue;
            };
            let display: String = entry.get_value("DisplayName").unwrap_or_default();
            if !looks_like_lumen_next(&display) {
                continue;
            }
            let version: String = entry.get_value("DisplayVersion").unwrap_or_default();
            let location: String = entry.get_value("InstallLocation").unwrap_or_default();
            found.installed = true;
            if found.version.is_empty() {
                found.version = version.trim().to_string();
            }
            if found.path.is_empty() {
                found.path = location.trim().trim_matches('"').to_string();
            }
            if !found.version.is_empty() && !found.path.is_empty() {
                break;
            }
        }
        if found.installed && !found.version.is_empty() && !found.path.is_empty() {
            break;
        }
    }
    found
}

#[cfg(not(windows))]
fn registry_state() -> InstallState {
    InstallState::default()
}

/// 安装目录跟着安装包里的产品名走，几种可能的落点都找一遍，
/// 最后再扫一眼 `Programs` 下的近似目录，免得产品名一改就认不出来。
///
/// 「近似」必须限定在 Lumen Next 自己身上：`%LOCALAPPDATA%\Programs` 下还躺着
/// NovaLink Lumen、NovaLink School、NovaLink 这些同族软件，只看 `novalink` 会把它们
/// 认成 Lumen Next 已经装好，卡片就会一直显示「已安装」而不给安装按钮。
fn looks_like_lumen_next(name: &str) -> bool {
    let squashed: String = name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect::<String>()
        .to_lowercase();
    squashed.contains("lumennext")
}

fn path_candidates() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Some(base) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
        let programs = base.join("Programs");
        dirs.push(programs.join("novalink-lumen-next"));
        dirs.push(programs.join("NovaLink Lumen Next"));
        dirs.push(base.join("novalink-lumen-next"));
        dirs.push(base.join("NovaLink Lumen Next"));
        if let Ok(entries) = std::fs::read_dir(&programs) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                if looks_like_lumen_next(&name) {
                    dirs.push(entry.path());
                }
            }
        }
    }
    for var in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Some(base) = std::env::var_os(var).map(PathBuf::from) {
            dirs.push(base.join("NovaLink Lumen Next"));
            dirs.push(base.join("novalink-lumen-next"));
        }
    }

    let mut out: Vec<PathBuf> = Vec::new();
    for dir in dirs {
        for exe in ["novalink-lumen-next.exe", "NovaLink Lumen Next.exe"] {
            let path = dir.join(exe);
            if path.is_file() {
                out.push(path);
            }
        }
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let is_exe = path
                .extension()
                .map(|ext| ext.eq_ignore_ascii_case("exe"))
                .unwrap_or(false);
            if !is_exe {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if looks_like_lumen_next(&name) {
                out.push(path);
            }
        }
    }
    out
}

fn detect_install() -> InstallState {
    let mut state = registry_state();
    if let Some(hit) = path_candidates().into_iter().next() {
        state.installed = true;
        if state.path.is_empty() {
            state.path = hit.to_string_lossy().to_string();
        }
    }
    state
}

/* ---------- 清单 ---------- */

/// 取远端清单；10 分钟内直接复用，过期后带 If-None-Match 去问一声「变了没」。
async fn load_remote(dir: &Path) -> Remote {
    let cache = CACHE.get_or_init(|| Mutex::new(None));
    let token = token(dir);

    {
        let guard = cache.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(entry) = guard.as_ref() {
            if entry.at.elapsed() < CACHE_TTL {
                return entry.remote.clone();
            }
        }
    }

    let previous = {
        let guard = cache.lock().unwrap_or_else(|e| e.into_inner());
        guard
            .as_ref()
            .map(|entry| (entry.repo_etag.clone(), entry.release_etag.clone(), entry.remote.clone()))
    };

    let have_previous = previous.is_some();
    let (repo_etag, release_etag, mut remote) = match previous {
        Some((repo, release, remote)) => (repo, release, remote),
        None => (None, None, Remote::blank()),
    };

    let client = match client() {
        Ok(client) => client,
        Err(message) => return Remote::unavailable("network", &message),
    };

    // 1) 仓库本身：名字、简介、默认分支（README 从哪个分支读）
    let repo_url = format!("{API}/repos/{REPO}");
    let mut repo_req = client
        .get(&repo_url)
        .header("Accept", "application/vnd.github+json")
        .timeout(Duration::from_secs(12));
    repo_req = authorized(repo_req, token.as_ref());
    repo_req = with_etag(repo_req, repo_etag.as_ref());

    let mut next_repo_etag = repo_etag.clone();
    match repo_req.send().await {
        Ok(res) if res.status().as_u16() == 304 => {
            // 没变，沿用上一轮的仓库信息
        }
        Ok(res) => {
            let status = res.status();
            let private_without_token = status.as_u16() == 404;
            let refused_with_token = status.as_u16() == 403 && token.is_some();
            if private_without_token || refused_with_token {
                // 私有仓库在没有令牌时就是 404；给一句人等得起的话
                let message = if private_without_token {
                    "仓库还没公开，等发布后这里会自动出现说明。"
                } else {
                    "这个令牌看不到这个仓库，换一个有权限的再试一次。"
                };
                remember(cache, &mut remote, next_repo_etag, release_etag, true);
                return Remote::unavailable("private", message);
            }
            if !status.is_success() {
                if have_previous {
                    remember(cache, &mut remote, next_repo_etag, release_etag, false);
                    return remote;
                }
                return Remote::unavailable("network", "GitHub 那边暂时没回应，过一会儿再试一次。");
            }
            next_repo_etag = etag_of(&res);
            match res.json::<RepoJson>().await {
                Ok(json) => {
                    if !json.default_branch.is_empty() {
                        remote.branch = json.default_branch;
                    }
                    if !json.html_url.is_empty() {
                        remote.repo_url = json.html_url;
                    }
                    remote.description = json.description.unwrap_or_default();
                }
                Err(_) => {
                    if have_previous {
                        remember(cache, &mut remote, next_repo_etag, release_etag, false);
                        return remote;
                    }
                    return Remote::unavailable("network", "GitHub 那边的回应读不懂，过一会儿再试一次。");
                }
            }
        }
        Err(_) => {
            // 上一轮的结果已经在 remote 里了，网络断了就继续用缓存
            if have_previous {
                return remote;
            }
            return Remote::unavailable("network", "暂时连不上 GitHub，稍后再试一次。");
        }
    }

    // 2) 最新发布。`/releases/latest` 只认正式版：仓库只有测试版时它给 404，
    //    这时候退回发布列表取最新的一条，否则用户会遇到「有包却装不了」。
    remote.available = true;
    remote.reason.clear();
    let latest_url = format!("{API}/repos/{REPO}/releases/latest");
    let mut next_release_etag = release_etag.clone();

    let mut latest_req = client
        .get(&latest_url)
        .header("Accept", "application/vnd.github+json")
        .timeout(Duration::from_secs(12));
    latest_req = authorized(latest_req, token.as_ref());
    latest_req = with_etag(latest_req, release_etag.as_ref());

    let mut release: Option<ReleaseJson> = None;
    // 304 表示「还是上次那一份」，沿用缓存，不重新解析
    let mut unchanged = false;
    match latest_req.send().await {
        Ok(res) if res.status().as_u16() == 304 => unchanged = true,
        Ok(res) if res.status().is_success() => {
            next_release_etag = etag_of(&res);
            release = res.json::<ReleaseJson>().await.ok();
        }
        Ok(_) => {}
        Err(_) => {
            if have_previous {
                remember(cache, &mut remote, next_repo_etag, release_etag.clone(), false);
                return remote;
            }
            return Remote::unavailable("network", "暂时连不上 GitHub，稍后再试一次。");
        }
    }

    if release.is_none() && !unchanged {
        let list_url = format!("{API}/repos/{REPO}/releases?per_page=20");
        let mut list_req = client
            .get(&list_url)
            .header("Accept", "application/vnd.github+json")
            .timeout(Duration::from_secs(12));
        list_req = authorized(list_req, token.as_ref());
        if let Ok(res) = list_req.send().await {
            if res.status().is_success() {
                if let Ok(items) = res.json::<Vec<ReleaseJson>>().await {
                    // 先挑正式版；只有测试版时就取最新那条，别让用户对着空按钮
                    release = items
                        .iter()
                        .find(|item| !item.draft && !item.prerelease)
                        .or_else(|| items.iter().find(|item| !item.draft))
                        .cloned();
                }
            }
        }
    }

    match release {
        Some(json) => {
            remote.tag = json.tag_name.trim().to_string();
            remote.version = version_of(&json.tag_name);
            remote.notes = json.body.trim().to_string();
            remote.prerelease = json.prerelease;
            remote.published_at = json.published_at.unwrap_or_default();
            match pick_asset(&json.assets) {
                Some(asset) => {
                    remote.asset_name = safe_name(&asset.name);
                    remote.asset_size = asset.size;
                    remote.download_url = asset.browser_download_url.clone();
                }
                None => remote.no_release(),
            }
        }
        None => {
            // 304 或者上一轮已经把安装包记下了：沿用缓存里的版本信息
            if !unchanged && remote.download_url.is_empty() {
                remote.no_release();
            }
        }
    }

    if !remote.download_url.is_empty() {
        remote.reason.clear();
    }

    remember(cache, &mut remote, next_repo_etag, next_release_etag, false);
    remote
}

fn remember(
    cache: &Mutex<Option<Cache>>,
    remote: &mut Remote,
    repo_etag: Option<String>,
    release_etag: Option<String>,
    unavailable: bool,
) {
    if unavailable {
        // 取不到就清空缓存里的安装包信息，避免界面继续显示一个装着装不下来的按钮
        remote.available = false;
        remote.download_url.clear();
    }
    let mut guard = cache.lock().unwrap_or_else(|e| e.into_inner());
    *guard = Some(Cache {
        at: Instant::now(),
        repo_etag,
        release_etag,
        remote: remote.clone(),
    });
}

pub async fn info(dir: PathBuf) -> LumenNextInfo {
    let remote = load_remote(&dir).await;
    let installed = tauri::async_runtime::spawn_blocking(detect_install)
        .await
        .unwrap_or_default();
    let token_present = token(&dir).is_some();
    let update_available = remote.available
        && !remote.download_url.is_empty()
        && installed.installed
        && !installed.version.is_empty()
        && is_newer(&remote.version, &installed.version);

    LumenNextInfo {
        key: KEY.to_string(),
        name: PRODUCT.to_string(),
        tagline: TAGLINE.to_string(),
        description: remote.description,
        repo: REPO.to_string(),
        repo_url: remote.repo_url,
        branch: remote.branch,
        version: remote.version,
        tag: remote.tag,
        published_at: remote.published_at,
        asset_name: remote.asset_name,
        asset_size: remote.asset_size,
        download_url: remote.download_url,
        notes: remote.notes,
        prerelease: remote.prerelease,
        available: remote.available,
        reason: remote.reason,
        reason_kind: remote.reason_kind,
        token_present,
        installed: installed.installed,
        installed_version: installed.version,
        install_path: installed.path,
        update_available,
    }
}

/* ---------- 说明（README） ---------- */

fn readme_fallback(reason: &str) -> String {
    format!(
        "## 说明还没能取到\n\n\
         NovaLink Lumen Next 的介绍直接来自它的 GitHub 仓库。{reason}\n\n\
         - 仓库地址：[{repo}](https://github.com/{repo})\n\
         - 已经拿到安装包的话，卡片上的按钮会变成可安装状态；没拿到时按钮不会亮。\n\
         - 网络恢复后点一下「刷新」就能重新取一次。\n",
        repo = REPO
    )
}

pub async fn readme(dir: PathBuf) -> String {
    let cache = README.get_or_init(|| Mutex::new(None));
    {
        let guard = cache.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((at, text)) = guard.as_ref() {
            if at.elapsed() < CACHE_TTL {
                return text.clone();
            }
        }
    }

    let remote = load_remote(&dir).await;
    let token = token(&dir);
    let client = match client() {
        Ok(client) => client,
        Err(message) => return readme_fallback(&message),
    };

    let mut text: Option<String> = None;

    // 优先走 api.github.com：清单已经在这一台上问过了，少一次握手；
    // 而且实测 raw.githubusercontent.com 在这边偶尔要等两三秒甚至超时。
    if remote.available {
        let api_url = format!("{API}/repos/{REPO}/contents/README.md");
        let mut req = client
            .get(&api_url)
            .header("Accept", "application/vnd.github.raw")
            .timeout(Duration::from_secs(10));
        req = authorized(req, token.as_ref());
        if let Ok(res) = req.send().await {
            if res.status().is_success() {
                if let Ok(body) = res.text().await {
                    let body = body.trim().to_string();
                    if !body.is_empty() && !body.starts_with('{') {
                        text = Some(body);
                    }
                }
            }
        }
    }

    // 再试 raw：有些网络里 api 被限流，raw 反而通
    if text.is_none() {
        let raw_url = format!("{RAW}/{REPO}/{}/README.md", remote.branch);
        let mut req = client.get(&raw_url).timeout(Duration::from_secs(8));
        req = authorized(req, token.as_ref());
        if let Ok(res) = req.send().await {
            if res.status().is_success() {
                if let Ok(body) = res.text().await {
                    let body = body.trim().to_string();
                    if !body.is_empty() {
                        text = Some(body);
                    }
                }
            }
        }
    }

    // 最后试 contents 的 base64 形态（Accept 头被忽略时会走回 JSON）
    if text.is_none() && remote.available {
        let api_url = format!("{API}/repos/{REPO}/contents/README.md");
        let mut req = client
            .get(&api_url)
            .header("Accept", "application/vnd.github+json")
            .timeout(Duration::from_secs(10));
        req = authorized(req, token.as_ref());
        if let Ok(res) = req.send().await {
            if res.status().is_success() {
                if let Ok(json) = res.json::<serde_json::Value>().await {
                    if let Some(encoded) = json.get("content").and_then(|v| v.as_str()) {
                        text = decode_base64(encoded);
                    }
                }
            }
        }
    }

    let text = match text {
        Some(text) => text,
        None if !remote.available => readme_fallback(&remote.reason),
        None => {
            // 仓库在但 README 取不到：给一段有用的默认说明，不留白
            format!(
                "## {product}\n\n{tagline}。\n\n\
                 仓库里还没有可读的说明文件，先看看发布页有没有更新吧：\n\n\
                 - [发布页]({repo}/releases)\n",
                product = PRODUCT,
                tagline = TAGLINE,
                repo = remote.repo_url
            )
        }
    };

    let mut guard = cache.lock().unwrap_or_else(|e| e.into_inner());
    *guard = Some((Instant::now(), text.clone()));
    text
}

/* ---------- 分片规划 ---------- */

fn plan_chunks(total: u64, parts: usize) -> Vec<(u64, u64)> {
    if total == 0 || parts == 0 {
        return Vec::new();
    }
    let chunk = total.div_ceil(parts as u64).max(1);
    let mut out = Vec::new();
    let mut start = 0u64;
    while start < total {
        let end = (start + chunk).min(total) - 1;
        out.push((start, end));
        start = end + 1;
    }
    out
}

fn total_from_content_range(value: &str) -> Option<u64> {
    let tail = value.rsplit('/').next()?.trim();
    tail.parse::<u64>().ok()
}

/* ---------- 下载 ---------- */

pub async fn download(app: AppHandle, dir: PathBuf) -> Result<String, String> {
    if DOWNLOADING.swap(true, Ordering::SeqCst) {
        return Err("已经有一个安装包在下载了，等它完成再点一次。".to_string());
    }
    let emit_app = app.clone();
    let progress: ProgressFn = Arc::new(move |payload| {
        let _ = emit_app.emit("lumennext://progress", payload);
    });
    let result = download_inner(&dir, progress).await;
    DOWNLOADING.store(false, Ordering::SeqCst);
    result
}

async fn download_inner(dir: &Path, progress: ProgressFn) -> Result<String, String> {
    let remote = load_remote(dir).await;
    if !remote.available || remote.download_url.is_empty() {
        let reason = if remote.reason.is_empty() {
            "现在还没有可以下载的安装包，等发布后再试一次。"
        } else {
            remote.reason.as_str()
        };
        return Err(reason.to_string());
    }

    let folder = dir.join("downloads");
    std::fs::create_dir_all(&folder).map_err(|e| format!("没有建成下载目录：{e}"))?;
    let target = folder.join(safe_name(&remote.asset_name));
    let client = client()?;
    let total = download_to(&client, &remote.download_url, &target, progress.clone()).await?;

    let payload = LumenNextProgress {
        key: KEY.to_string(),
        percent: 100.0,
        done: total,
        total,
        speed: 0,
        eta: 0,
        threads: THREADS,
        state: "done".to_string(),
    };
    progress(payload);
    Ok(target.to_string_lossy().to_string())
}

async fn download_to(
    client: &reqwest::Client,
    url: &str,
    target: &Path,
    progress: ProgressFn,
) -> Result<u64, String> {
    let part = target.with_extension("part");
    let _ = std::fs::remove_file(&part);

    // 先拿一个字节探路：206 说明服务器认 Range，能切片；200 说明只能单线路。
    let probe = client
        .get(url)
        .header("Range", "bytes=0-0")
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|_| "没连上下载服务器，检查网络后再试一次。".to_string())?;
    let ranges_ok = probe.status().as_u16() == 206;
    let total = if ranges_ok {
        probe
            .headers()
            .get("content-range")
            .and_then(|v| v.to_str().ok())
            .and_then(total_from_content_range)
            .or_else(|| probe.content_length())
            .unwrap_or(0)
    } else {
        probe.content_length().unwrap_or(0)
    };

    let done = Arc::new(AtomicU64::new(0));
    let stop = Arc::new(AtomicBool::new(false));
    let threads = if ranges_ok && total > 0 {
        plan_chunks(total, THREADS).len()
    } else {
        1
    };

    let ticker = {
        let done = done.clone();
        let stop = stop.clone();
        let progress = progress.clone();
        tokio::spawn(async move {
            let mut last_done = 0u64;
            let mut last_at = Instant::now();
            loop {
                tokio::time::sleep(Duration::from_millis(250)).await;
                if stop.load(Ordering::Relaxed) {
                    break;
                }
                let now = Instant::now();
                let current = done.load(Ordering::Relaxed);
                let span = now.duration_since(last_at).as_secs_f64().max(0.001);
                let speed = ((current.saturating_sub(last_done)) as f64 / span) as u64;
                let remaining = total.saturating_sub(current);
                let eta = if speed > 0 { remaining / speed } else { 0 };
                let percent = if total > 0 {
                    (current as f64 / total as f64) * 100.0
                } else {
                    0.0
                };
                progress(LumenNextProgress {
                    key: KEY.to_string(),
                    percent,
                    done: current,
                    total,
                    speed,
                    eta,
                    threads,
                    state: "running".to_string(),
                });
                last_done = current;
                last_at = now;
            }
        })
    };

    let outcome = if ranges_ok && total > 0 {
        download_ranges(client, url, &part, total, done.clone(), threads).await
    } else {
        download_single(client, url, &part, done.clone(), total).await
    };

    stop.store(true, Ordering::Relaxed);
    let _ = ticker.await;

    if let Err(message) = outcome {
        let _ = std::fs::remove_file(&part);
        return Err(message);
    }

    // 64 个句柄各写各的区段，收口时统一刷一次盘，再改名成正式文件
    let file = tokio::fs::OpenOptions::new()
        .write(true)
        .open(&part)
        .await
        .map_err(|e| format!("下载好了但打不开临时文件：{e}"))?;
    file.sync_all().await.map_err(|e| format!("落盘失败：{e}"))?;
    drop(file);

    if target.exists() {
        let _ = std::fs::remove_file(target);
    }
    std::fs::rename(&part, target).map_err(|e| format!("下载好了但放不到位：{e}"))?;
    Ok(total)
}

async fn download_ranges(
    client: &reqwest::Client,
    url: &str,
    part: &Path,
    total: u64,
    done: Arc<AtomicU64>,
    threads: usize,
) -> Result<(), String> {
    let file = tokio::fs::File::create(part)
        .await
        .map_err(|e| format!("写不进下载目录：{e}"))?;
    file.set_len(total)
        .await
        .map_err(|e| format!("没法给文件定大小：{e}"))?;
    drop(file);

    let mut handles = Vec::new();
    for (start, end) in plan_chunks(total, threads) {
        let client = client.clone();
        let url = url.to_string();
        let path = part.to_path_buf();
        let done = done.clone();
        handles.push(tokio::spawn(async move {
            let res = client
                .get(&url)
                .header("Range", format!("bytes={start}-{end}"))
                .timeout(Duration::from_secs(60))
                .send()
                .await
                .map_err(|_| "下载中途断了，重新点一次就会从头再来。".to_string())?;
            if res.status().as_u16() != 206 {
                return Err("下载服务器没有按分段回应，换成单线路重试一次。".to_string());
            }
            // 每个任务自己开一个写句柄，各自 seek 到自己的起点，互不踩指针
            let mut file = tokio::fs::OpenOptions::new()
                .write(true)
                .open(&path)
                .await
                .map_err(|e| format!("写文件失败：{e}"))?;
            file.seek(std::io::SeekFrom::Start(start))
                .await
                .map_err(|e| format!("定位文件失败：{e}"))?;

            let mut stream = res.bytes_stream();
            while let Some(chunk) = stream.next().await {
                let bytes = chunk.map_err(|_| "下载中途断了，重新点一次就会从头再来。".to_string())?;
                file.write_all(&bytes)
                    .await
                    .map_err(|e| format!("写文件失败：{e}"))?;
                done.fetch_add(bytes.len() as u64, Ordering::Relaxed);
            }
            file.flush().await.map_err(|e| format!("落盘失败：{e}"))?;
            Ok::<(), String>(())
        }));
    }

    let mut first_error: Option<String> = None;
    for handle in handles {
        match handle.await {
            Ok(Ok(())) => {}
            Ok(Err(message)) => {
                if first_error.is_none() {
                    first_error = Some(message);
                }
            }
            Err(_) => {
                if first_error.is_none() {
                    first_error = Some("下载任务没有完成，请再试一次。".to_string());
                }
            }
        }
    }
    match first_error {
        Some(message) => Err(message),
        None => Ok(()),
    }
}

async fn download_single(
    client: &reqwest::Client,
    url: &str,
    part: &Path,
    done: Arc<AtomicU64>,
    _total: u64,
) -> Result<(), String> {
    let res = client
        .get(url)
        .timeout(Duration::from_secs(60))
        .send()
        .await
        .map_err(|_| "没连上下载服务器，检查网络后再试一次。".to_string())?
        .error_for_status()
        .map_err(|_| "这个安装包现在拿不到，过一会儿再试一次。".to_string())?;

    let mut file = tokio::fs::File::create(part)
        .await
        .map_err(|e| format!("写不进下载目录：{e}"))?;
    let mut stream = res.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|_| "下载中途断了，重新点一次就会从头再来。".to_string())?;
        file.write_all(&bytes)
            .await
            .map_err(|e| format!("写文件失败：{e}"))?;
        done.fetch_add(bytes.len() as u64, Ordering::Relaxed);
    }
    file.flush().await.map_err(|e| format!("落盘失败：{e}"))?;
    Ok(())
}

/* ---------- 静默安装 ---------- */

/// NSIS 安装包头部带 "Nullsoft" 标记；有它才敢用 /S，否则会静默失败
pub(crate) fn is_nsis(path: &Path) -> bool {
    use std::io::Read;
    let Ok(mut file) = std::fs::File::open(path) else {
        return false;
    };
    let mut head = vec![0u8; 512 * 1024];
    let Ok(read) = file.read(&mut head) else {
        return false;
    };
    head[..read]
        .windows(b"Nullsoft".len())
        .any(|window| window == &b"Nullsoft"[..])
}

pub(crate) fn launch_installer(path: &Path, silent: bool) -> Result<(), String> {
    // `start "" /wait` 让安装包脱离 Hub 进程树跑，Hub 关掉也能装完；
    // `/wait` 保证我们等它结束再去核对版本。
    let mut command = std::process::Command::new("cmd");
    command.args(["/c", "start", "", "/wait"]).arg(path.as_os_str());
    if silent {
        command.arg("/S");
    }
    command
        .status()
        .map_err(|e| format!("安装程序没有跑起来：{e}"))?;
    Ok(())
}

pub async fn install(app: AppHandle, dir: PathBuf, path: String) -> Result<LumenNextInfo, String> {
    let installer = PathBuf::from(&path);
    if !installer.is_file() {
        return Err("安装包已经不在了，重新下载一次就能装。".to_string());
    }
    if !is_nsis(&installer) {
        return Err("这个安装包不是静默安装格式，双击它完成安装会更稳妥。".to_string());
    }

    // 安装过程没有进度可报，但界面要知道「已经从下载切到安装」了
    let _ = app.emit(
        "lumennext://progress",
        LumenNextProgress {
            key: KEY.to_string(),
            percent: 100.0,
            done: 0,
            total: 0,
            speed: 0,
            eta: 0,
            threads: 0,
            state: "installing".to_string(),
        },
    );

    tauri::async_runtime::spawn_blocking(move || launch_installer(&installer, true))
        .await
        .map_err(|_| "安装程序没有跑起来，请再试一次。".to_string())??;

    // 安装器写完注册表才退出，但文件系统与登记信息可能有几百毫秒的延迟
    for _ in 0..20 {
        let state = tauri::async_runtime::spawn_blocking(detect_install)
            .await
            .unwrap_or_default();
        if state.installed && !state.version.is_empty() {
            return Ok(info(dir).await);
        }
        tokio::time::sleep(Duration::from_millis(300)).await;
    }

    let state = tauri::async_runtime::spawn_blocking(detect_install)
        .await
        .unwrap_or_default();
    if state.installed {
        return Ok(info(dir).await);
    }
    Err("安装程序已经跑完，但没在这台电脑上找到安装记录。可以手动运行数据目录 downloads 里的安装包再试一次。".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_decodes_utf8_text() {
        assert_eq!(
            decode_base64("IyDmoIfpopgKSGVsbG8=").as_deref(),
            Some("# 标题\nHello")
        );
        assert!(decode_base64("不是 base64").is_none());
    }

    #[test]
    fn version_comparison_is_conservative() {
        assert!(is_newer("0.2.0", "0.1.1"));
        assert!(is_newer("v1.0", "0.9.9"));
        assert!(!is_newer("0.1.1", "0.1.1"));
        assert!(!is_newer("0.1.1", "0.2.0"));
        // 数不出数字就不乱提示更新
        assert!(!is_newer("最新版", "0.1.1"));
    }

    #[test]
    fn chunks_cover_the_whole_file_without_gaps() {
        let ranges = plan_chunks(3_618_651, THREADS);
        assert_eq!(ranges.len(), THREADS);
        assert_eq!(ranges.first().unwrap().0, 0);
        assert_eq!(ranges.last().unwrap().1, 3_618_650);
        for pair in ranges.windows(2) {
            assert_eq!(pair[0].1 + 1, pair[1].0);
        }
        // 很小或很大的文件也不能切出空洞
        assert_eq!(plan_chunks(1, THREADS).len(), 1);
        assert_eq!(plan_chunks(0, THREADS).len(), 0);
        assert_eq!(plan_chunks(5, 2), vec![(0, 2), (3, 4)]);
    }

    /// 同族软件（NovaLink、NovaLink Lumen、NovaLink School、Hub 自己）都不能被当成 Lumen Next，
    /// 否则卡片会一直显示「已安装」，用户永远看不到安装按钮。
    #[test]
    fn install_probe_ignores_sibling_products() {
        assert!(looks_like_lumen_next("NovaLink Lumen Next"));
        assert!(looks_like_lumen_next("novalink-lumen-next.exe"));
        assert!(looks_like_lumen_next("NovaLinkLumenNext.exe"));
        assert!(!looks_like_lumen_next("NovaLink Lumen"));
        assert!(!looks_like_lumen_next("NovaLink.Lumen.exe"));
        assert!(!looks_like_lumen_next("NovaLink School"));
        assert!(!looks_like_lumen_next("NovaLink School.exe"));
        assert!(!looks_like_lumen_next("novalink-hub.exe"));
        assert!(!looks_like_lumen_next("NovaLink"));
    }

    #[test]
    fn asset_pick_prefers_setup_exe() {
        let assets = vec![
            AssetJson {
                name: "NovaLinkLumenNext-Setup-0.1.1.exe".to_string(),
                size: 10,
                browser_download_url: "u".to_string(),
            },
            AssetJson {
                name: "checksum.txt".to_string(),
                size: 2,
                browser_download_url: "c".to_string(),
            },
        ];
        assert_eq!(pick_asset(&assets).unwrap().name, "NovaLinkLumenNext-Setup-0.1.1.exe");
    }

    /// 真网络：把 3.6 MB 的安装包切成 64 片下到临时目录，核对大小与文件头。
    /// 默认跳过（`cargo test -- --ignored` 才跑），别让离线环境卡在这里。
    #[test]
    #[ignore = "需要网络：验证 64 分片下载"]
    fn downloads_real_installer_in_64_parts() {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("建不起运行时");
        runtime.block_on(async {
            let dir = std::env::temp_dir();
            let remote = load_remote(&dir).await;
            assert!(remote.available, "repo unavailable: {}", remote.reason);
            assert!(!remote.download_url.is_empty(), "no asset: {}", remote.reason);

            let target = std::env::temp_dir()
                .join("novalink-lumen-next-test")
                .join("setup.exe");
            if let Some(parent) = target.parent() {
                std::fs::create_dir_all(parent).unwrap();
            }
            let seen = Arc::new(std::sync::atomic::AtomicU64::new(0));
            let biggest = Arc::new(Mutex::new(0.0f64));
            let progress: ProgressFn = {
                let seen = seen.clone();
                let biggest = biggest.clone();
                Arc::new(move |p: LumenNextProgress| {
                    seen.fetch_add(1, Ordering::Relaxed);
                    let mut top = biggest.lock().unwrap();
                    if p.percent > *top {
                        *top = p.percent;
                    }
                })
            };

            let client = client().unwrap();
            let total = download_to(&client, &remote.download_url, &target, progress)
                .await
                .expect("download failed");
            assert!(total > 1_000_000, "unexpected size {total}");
            let written = std::fs::metadata(&target).unwrap().len();
            assert_eq!(written, total, "file size mismatch");
            let head = std::fs::read(&target).unwrap();
            assert_eq!(&head[..2], b"MZ", "not a windows executable");
            assert!(is_nsis(&target), "release asset is not an NSIS installer");
            assert!(seen.load(Ordering::Relaxed) > 0, "no progress events");
            println!(
                "下载完成：{total} 字节，进度事件 {} 次，最高 {:.0}%",
                seen.load(Ordering::Relaxed),
                *biggest.lock().unwrap()
            );
        });
    }
}
