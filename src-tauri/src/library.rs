use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

/// 一条库记录，字段名与前端保持一致（camelCase）
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AppRecord {
    pub id: String,
    pub name: String,
    pub exe: String,
    #[serde(default)]
    pub version: Option<String>,
    #[serde(default)]
    pub publisher: Option<String>,
    #[serde(default)]
    pub size_mb: Option<u64>,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub added_at: i64,
    #[serde(default)]
    pub last_opened: Option<i64>,
}

#[derive(Serialize, Deserialize, Default)]
struct File {
    #[serde(default)]
    version: u32,
    #[serde(default)]
    apps: Vec<AppRecord>,
}

/// FNV-1a：同一条路径每次启动都得到同一个 id
pub fn id_for(exe: &str) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in exe.to_lowercase().as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x100_0000_01b3);
    }
    format!("{hash:016x}")
}

pub fn now_ms() -> i64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn store_path(dir: &Path) -> PathBuf {
    dir.join("library.json")
}

/// 读不出来时返回空库——首次启动、文件损坏都不该让窗口打不开
pub fn load(dir: &Path) -> Vec<AppRecord> {
    let path = store_path(dir);
    let Ok(raw) = fs::read_to_string(&path) else {
        return Vec::new();
    };
    match serde_json::from_str::<File>(&raw) {
        Ok(file) => file.apps,
        Err(err) => {
            eprintln!("library.json 读取失败（{err}），本次以空库启动");
            Vec::new()
        }
    }
}

pub fn save(dir: &Path, apps: &[AppRecord]) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| format!("无法创建数据目录：{e}"))?;
    let payload = File {
        version: 1,
        apps: apps.to_vec(),
    };
    let body = serde_json::to_string_pretty(&payload).map_err(|e| format!("写入失败：{e}"))?;

    // 先写临时文件再替换，避免写到一半断电留下半截 JSON
    let tmp = dir.join("library.json.tmp");
    fs::write(&tmp, body).map_err(|e| format!("写入失败：{e}"))?;
    fs::rename(&tmp, store_path(dir)).map_err(|e| format!("保存失败：{e}"))?;
    Ok(())
}

pub fn size_mb_of(exe: &Path) -> Option<u64> {
    let bytes = fs::metadata(exe).ok()?.len();
    if bytes == 0 {
        return None;
    }
    Some((bytes / (1024 * 1024)).max(1))
}