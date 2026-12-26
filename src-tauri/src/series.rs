//! NovaLink 系列：向官网服务器取版本清单，把安装包下到本地。
//!
//! 目前维护的只有 Lumen 与 School 两个软件，服务器那头的通道也就这两个；
//! 这里只认「有版本号且有下载地址」的通道，没有的就诚实显示「官网还没放出版本」。

use std::path::{Path, PathBuf};
use std::time::Duration;

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncWriteExt;

const BASE: &str = "http://121.41.174.153:3210";

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SeriesProduct {
    pub key: String,
    pub name: String,
    pub tagline: String,
    pub version: String,
    pub url: String,
    pub page: String,
    pub filename: String,
    pub notes: String,
}

struct Slot {
    key: &'static str,
    name: &'static str,
    tagline: &'static str,
    page: &'static str,
}

const SLOTS: [Slot; 2] = [
    Slot {
        key: "lumen",
        name: "NovaLink Lumen",
        tagline: "启动器 · 版本管理与游戏启动",
        page: "/products/lumen",
    },
    Slot {
        key: "school",
        name: "NovaLink School",
        tagline: "校园协作 · 作业与通知",
        page: "/products/school",
    },
];

#[derive(Deserialize)]
struct UpdateInfo {
    #[serde(default)]
    latest_version: String,
    #[serde(default)]
    download_url: Option<String>,
    #[serde(default)]
    filename: String,
    #[serde(default)]
    notes: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SeriesProgress {
    key: String,
    name: String,
    percent: f64,
    done: u64,
    total: u64,
    state: String,
}

// 下载大文件不能设总时限，否则传到一半就被掐断；查清单和探路各自用短时限。
fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("NovaLink-Hub/0.1")
        .connect_timeout(Duration::from_secs(8))
        .build()
        .map_err(|e| format!("网络组件没有起来：{e}"))
}

/// 逐个通道问一遍。第一台不通就整体报错，后面某台没配置则那条留空。
pub async fn list() -> Result<Vec<SeriesProduct>, String> {
    let client = client()?;
    let mut out = Vec::new();
    let mut first_error: Option<String> = None;

    for (index, slot) in SLOTS.iter().enumerate() {
        let url = format!("{BASE}/api/update/info?platform={}", slot.key);
        let info = match client.get(&url).timeout(Duration::from_secs(8)).send().await {
            Ok(res) if res.status().is_success() => res.json::<UpdateInfo>().await.ok(),
            Ok(_) => None,
            Err(e) => {
                if index == 0 {
                    let _ = e;
                    first_error = Some("连不上 NovaLink 服务器，检查网络后再试一次。".to_string());
                    break;
                }
                None
            }
        };

        let (version, download, filename, notes) = match info {
            Some(i) => (
                i.latest_version.trim().to_string(),
                i.download_url.unwrap_or_default().trim().to_string(),
                i.filename.trim().to_string(),
                i.notes.trim().to_string(),
            ),
            None => (String::new(), String::new(), String::new(), String::new()),
        };

        // 服务器没登记版本时，官网仍有固定的分发入口 /download/<key>，
        // 直接用它，用户点下载就能拿到官网放出的最新安装包。
        let mut version = version;
        let mut url = if download.starts_with("http") {
            download
        } else {
            String::new()
        };
        if url.is_empty() {
            let fallback = format!("{BASE}/download/{}", slot.key);
            if reachable(&fallback).await {
                url = fallback;
                if version.is_empty() {
                    version = "官网最新版".to_string();
                }
            }
        }

        out.push(SeriesProduct {
            key: slot.key.to_string(),
            name: slot.name.to_string(),
            tagline: slot.tagline.to_string(),
            version,
            url,
            page: format!("{BASE}{}", slot.page),
            filename: if filename.is_empty() {
                "NovaLink-Setup.exe".to_string()
            } else {
                filename
            },
            notes,
        });
    }

    if let Some(err) = first_error {
        return Err(err);
    }
    Ok(out)
}

/// 轻量探一下这个地址还在不在：官网没放出版本时，分发入口会是 404。
/// 这里只看站点自己的应答，不跟去别的机器 —— 安装包托管在外部站点时，
/// 那台机器通不通是下载那一刻的事，不该挡着界面上显示「有版本」。
async fn reachable(url: &str) -> bool {
    let Ok(probe) = reqwest::Client::builder()
        .user_agent("NovaLink-Hub/0.1")
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(8))
        .build()
    else {
        return false;
    };
    match probe.head(url).send().await {
        Ok(res) => res.status().is_success() || res.status().is_redirection(),
        Err(_) => false,
    }
}

/// 把安装包流式写到 `<dir>/downloads/`，边写边回报进度。
pub async fn download(
    app: AppHandle,
    dir: PathBuf,
    key: String,
    name: String,
    url: String,
    filename: String,
) -> Result<String, String> {
    if !url.starts_with("http") {
        return Err("这个版本还没有下载地址".to_string());
    }
    let safe_name = filename
        .rsplit(['/', '\\'])
        .next()
        .filter(|s| !s.is_empty() && !s.contains(':'))
        .unwrap_or("NovaLink-Setup.exe")
        .to_string();

    let folder = dir.join("downloads");
    std::fs::create_dir_all(&folder).map_err(|e| format!("没有建成下载目录：{e}"))?;
    let target = folder.join(&safe_name);
    let part = folder.join(format!("{safe_name}.part"));

    let client = client()?;
    let res = client
        .get(&url)
        .send()
        .await
        .map_err(|_| "没连上下载服务器，检查网络后再试一次。".to_string())?
        .error_for_status()
        .map_err(|_| "这个安装包现在拿不到，过一会儿再试一次。".to_string())?;
    let total = res.content_length().unwrap_or(0);

    let mut file = tokio::fs::File::create(&part)
        .await
        .map_err(|e| format!("写不进下载目录：{e}"))?;
    let mut stream = res.bytes_stream();
    let mut done: u64 = 0;
    let mut last_emit = 0u64;

    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|_| "下载中途断了，重新点一次下载就会从头再来。".to_string())?;
        file.write_all(&bytes)
            .await
            .map_err(|e| format!("写文件失败：{e}"))?;
        done += bytes.len() as u64;
        // 每 1% 或每 512 KB 报一次，界面不会刷屏
        let step = (total / 100).max(512 * 1024);
        if done - last_emit >= step {
            last_emit = done;
            let percent = if total > 0 {
                (done as f64 / total as f64) * 100.0
            } else {
                0.0
            };
            let _ = app.emit(
                "series://progress",
                SeriesProgress {
                    key: key.clone(),
                    name: name.clone(),
                    percent,
                    done,
                    total,
                    state: "running".to_string(),
                },
            );
        }
    }

    file.flush().await.map_err(|e| format!("落盘失败：{e}"))?;
    drop(file);

    if target.exists() {
        let _ = std::fs::remove_file(&target);
    }
    std::fs::rename(&part, &target).map_err(|e| format!("下载好了但放不到位：{e}"))?;

    let _ = app.emit(
        "series://progress",
        SeriesProgress {
            key,
            name,
            percent: 100.0,
            done,
            total: if total == 0 { done } else { total },
            state: "done".to_string(),
        },
    );

    Ok(target.to_string_lossy().to_string())
}

/// 打开安装包或网页：交给系统默认程序。
pub fn open(target: &str) -> Result<(), String> {
    let path = Path::new(target);
    if path.exists() {
        #[cfg(windows)]
        {
            std::process::Command::new("cmd")
                .args(["/c", "start", "", target])
                .spawn()
                .map_err(|e| format!("打不开这个文件：{e}"))?;
            return Ok(());
        }
    }
    #[cfg(windows)]
    {
        std::process::Command::new("cmd")
            .args(["/c", "start", "", target])
            .spawn()
            .map_err(|e| format!("打不开这个地址：{e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Err("这个平台还没有处理方式".to_string())
    }
}