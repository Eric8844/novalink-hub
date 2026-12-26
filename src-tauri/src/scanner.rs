use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};

use crate::library::{id_for, size_mb_of};

/// 扫描或挑选出来的候选程序，尚未加入库
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ScanCandidate {
    pub key: String,
    pub name: String,
    pub exe: String,
    #[serde(default)]
    pub version: Option<String>,
    #[serde(default)]
    pub publisher: Option<String>,
    #[serde(default)]
    pub size_mb: Option<u64>,
}

pub fn candidate_from_exe(exe: &Path) -> Option<ScanCandidate> {
    if !exe.is_file() {
        return None;
    }
    let name = exe
        .file_stem()
        .map(|s| s.to_string_lossy().trim().to_string())
        .filter(|s| !s.is_empty())?;
    let path = exe.to_string_lossy().to_string();
    Some(ScanCandidate {
        key: id_for(&path),
        name,
        exe: path,
        version: None,
        publisher: None,
        size_mb: size_mb_of(exe),
    })
}

#[cfg(windows)]
pub fn scan_installed() -> Vec<ScanCandidate> {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_32KEY, KEY_WOW64_64KEY};
    use winreg::RegKey;

    const UNINSTALL: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall";

    let mut found: Vec<ScanCandidate> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    let targets = [
        (HKEY_LOCAL_MACHINE, KEY_WOW64_64KEY),
        (HKEY_LOCAL_MACHINE, KEY_WOW64_32KEY),
        (HKEY_CURRENT_USER, KEY_WOW64_64KEY),
    ];

    for (hive, view) in targets {
        let root = RegKey::predef(hive);
        let Ok(key) = root.open_subkey_with_flags(UNINSTALL, KEY_READ | view) else {
            continue;
        };
        for entry in key.enum_keys().flatten() {
            let Ok(sub) = key.open_subkey_with_flags(&entry, KEY_READ | view) else {
                continue;
            };
            if let Some(candidate) = read_entry(&sub) {
                if seen.insert(candidate.exe.to_lowercase()) {
                    found.push(candidate);
                }
            }
        }
    }

    found.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    found
}

#[cfg(windows)]
fn read_entry(key: &winreg::RegKey) -> Option<ScanCandidate> {
    // 更新包、运行库补丁、以及隐藏的组件不该出现在候选里
    if key.get_value::<u32, _>("SystemComponent").unwrap_or(0) == 1 {
        return None;
    }
    if key.get_value::<String, _>("ParentKeyName").is_ok()
        || key.get_value::<String, _>("ParentDisplayName").is_ok()
    {
        return None;
    }
    if key
        .get_value::<String, _>("ReleaseType")
        .map(|v| v.eq_ignore_ascii_case("Update"))
        .unwrap_or(false)
    {
        return None;
    }

    let name = key.get_value::<String, _>("DisplayName").ok()?.trim().to_string();
    if name.is_empty() || name.starts_with("KB") {
        return None;
    }

    let exe = key
        .get_value::<String, _>("InstallLocation")
        .ok()
        .map(|raw| raw.trim().trim_matches('"').to_string())
        .filter(|raw| !raw.is_empty())
        .and_then(|dir| exe_in_dir(Path::new(&dir), &name))
        .or_else(|| {
            key.get_value::<String, _>("DisplayIcon")
                .ok()
                .and_then(|raw| exe_from_display_icon(&raw))
        })?;

    let version = key
        .get_value::<String, _>("DisplayVersion")
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty());
    let publisher = key
        .get_value::<String, _>("Publisher")
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty());
    let size_mb = key
        .get_value::<u32, _>("EstimatedSize")
        .ok()
        .filter(|kb| *kb > 0)
        .map(|kb| (kb as u64 / 1024).max(1))
        .or_else(|| size_mb_of(Path::new(&exe)));

    Some(ScanCandidate {
        key: id_for(&exe),
        name,
        exe,
        version,
        publisher,
        size_mb,
    })
}

#[cfg(windows)]
fn exe_from_display_icon(raw: &str) -> Option<String> {
    // 形如 `"C:\App\app.exe",0` 或 `C:\App\app.exe,0`
    let first = raw.split(',').next()?.trim().trim_matches('"').trim();
    if !first.to_lowercase().ends_with(".exe") {
        return None;
    }
    let path = PathBuf::from(first);
    if !path.is_file() || is_staged_copy(&path) {
        return None;
    }
    let stem = path.file_stem()?.to_string_lossy().to_lowercase();
    if looks_like_helper(&stem) {
        return None;
    }
    Some(path.to_string_lossy().to_string())
}

/// 安装包缓存、补丁缓存里的可执行文件都是安装器，不是应用本体
#[cfg(windows)]
fn is_staged_copy(path: &Path) -> bool {
    path.components().any(|part| {
        let text = part.as_os_str().to_string_lossy().to_lowercase();
        text.contains("package cache") || text.contains("$patchcache$") || text == "installer"
    })
}

#[cfg(windows)]
fn looks_like_helper(stem: &str) -> bool {
    const HINTS: [&str; 16] = [
        "unins",
        "setup",
        "install",
        "update",
        "patch",
        "upgrade",
        "helper",
        "crashpad",
        "crashreport",
        "report",
        "convert",
        "vcredist",
        "dxsetup",
        "uninst",
        "elevate",
        "repair",
    ];
    HINTS.iter().any(|hint| stem.contains(hint))
}

/// 从显示名里取用于比对的词：去掉版本号与过短的词
#[cfg(windows)]
fn name_tokens(name: &str) -> Vec<String> {
    name.split(|c: char| !c.is_alphanumeric())
        .filter(|token| token.chars().count() >= 3)
        .filter(|token| !token.chars().all(|c| c.is_ascii_digit()))
        .map(|token| token.to_lowercase())
        .collect()
}

#[cfg(windows)]
fn exe_in_dir(dir: &Path, app_name: &str) -> Option<String> {
    if !dir.is_dir() {
        return None;
    }
    let tokens = name_tokens(app_name);

    // 打分：名字越贴合越优先，同等贴合度下取体积更大的那个
    let mut best: Option<(u8, u64, String)> = None;
    for entry in std::fs::read_dir(dir).ok()?.flatten() {
        let path = entry.path();
        if !path.is_file() || path.extension().map(|e| !e.eq_ignore_ascii_case("exe")).unwrap_or(true) {
            continue;
        }
        let stem = path
            .file_stem()
            .map(|s| s.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        // 排除卸载器、安装器一类入口
        if looks_like_helper(&stem) {
            continue;
        }
        let score = if tokens.iter().any(|token| stem.contains(token)) { 0 } else { 1 };
        let size = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        let better = match &best {
            None => true,
            Some((bscore, bsize, _)) => score < *bscore || (score == *bscore && size > *bsize),
        };
        if better {
            best = Some((score, size, path.to_string_lossy().to_string()));
        }
    }
    best.map(|(_, _, path)| path)
}

#[cfg(not(windows))]
pub fn scan_installed() -> Vec<ScanCandidate> {
    Vec::new()
}

/// 系统文件对话框，让用户挑一个可执行文件
pub fn pick_executable() -> Option<ScanCandidate> {
    let picked = rfd::FileDialog::new()
        .set_title("选择要加入库的程序")
        .add_filter("可执行程序", &["exe"])
        .pick_file()?;
    candidate_from_exe(&picked)
}