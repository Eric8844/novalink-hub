mod catalog;
mod library;
mod lumen_next;
mod scanner;
mod series;

use library::{id_for, load, now_ms, save, AppRecord};
use lumen_next::LumenNextInfo;
use scanner::{pick_executable, scan_installed, ScanCandidate};
use series::SeriesProduct;

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use tauri::{Manager, State};

struct Hub {
    dir: PathBuf,
    apps: Mutex<Vec<AppRecord>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EnvInfo {
    platform: String,
    data_dir: String,
    version: String,
    preview: bool,
}

fn lock_apps(hub: &Hub) -> Result<std::sync::MutexGuard<'_, Vec<AppRecord>>, String> {
    hub.apps
        .lock()
        .map_err(|_| "库正忙，请稍后再试一次。".to_string())
}

#[tauri::command]
fn hub_env(hub: State<Hub>) -> EnvInfo {
    EnvInfo {
        platform: std::env::consts::OS.to_string(),
        data_dir: hub.dir.to_string_lossy().to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        preview: false,
    }
}

#[tauri::command]
fn library_list(hub: State<Hub>) -> Result<Vec<AppRecord>, String> {
    Ok(lock_apps(&hub)?.clone())
}

#[tauri::command]
async fn library_scan() -> Result<Vec<ScanCandidate>, String> {
    tauri::async_runtime::spawn_blocking(scan_installed)
        .await
        .map_err(|_| "扫描没有完成，请再试一次。".to_string())
}

#[tauri::command]
async fn library_pick() -> Result<Option<ScanCandidate>, String> {
    tauri::async_runtime::spawn_blocking(pick_executable)
        .await
        .map_err(|_| "选择文件的窗口没有打开，请再试一次。".to_string())
}

#[tauri::command]
fn library_add(hub: State<Hub>, items: Vec<ScanCandidate>) -> Result<Vec<AppRecord>, String> {
    let mut apps = lock_apps(&hub)?;
    let mut changed = 0usize;

    for item in items {
        if !Path::new(&item.exe).is_file() {
            continue;
        }
        if apps.iter().any(|a| a.exe.eq_ignore_ascii_case(&item.exe)) {
            continue;
        }
        apps.push(AppRecord {
            id: id_for(&item.exe),
            name: item.name,
            exe: item.exe,
            version: item.version,
            publisher: item.publisher,
            size_mb: item.size_mb,
            pinned: false,
            added_at: now_ms(),
            last_opened: None,
        });
        changed += 1;
    }

    if changed > 0 {
        let snapshot = apps.as_slice();
        save(&hub.dir, snapshot)?;
    }
    Ok(apps.clone())
}

#[tauri::command]
fn library_launch(hub: State<Hub>, id: String) -> Result<(), String> {
    let mut apps = lock_apps(&hub)?;
    let app = apps
        .iter_mut()
        .find(|a| a.id == id)
        .ok_or_else(|| "这条记录已经不在了。".to_string())?;

    let path = PathBuf::from(&app.exe);
    if !path.is_file() {
        return Err("这个程序已经不在原来的位置了，可能需要重新导入。".to_string());
    }

    let mut command = Command::new(&path);
    if let Some(dir) = path.parent() {
        command.current_dir(dir);
    }
    command
        .spawn()
        .map_err(|e| format!("没有启动起来：{e}"))?;

    app.last_opened = Some(now_ms());
    save(&hub.dir, apps.as_slice())
}

/// 安装或更新完成后把程序记进软件库：已有同路径记录就更新版本，没有就新增一条。
/// 找不到 exe（安装器没真装上）时什么也不做。
pub(crate) fn remember_installed(hub: &Hub, name: &str, exe: &str, version: &str) -> Result<bool, String> {
    let path = Path::new(exe);
    if exe.is_empty() || !path.is_file() {
        return Ok(false);
    }
    let mut apps = lock_apps(hub)?;
    let version = if version.trim().is_empty() {
        None
    } else {
        Some(version.trim().to_string())
    };
    let mut changed = false;
    if let Some(existing) = apps.iter_mut().find(|a| a.exe.eq_ignore_ascii_case(exe)) {
        if existing.version != version {
            existing.version = version;
            changed = true;
        }
    } else {
        apps.push(AppRecord {
            id: id_for(exe),
            name: name.to_string(),
            exe: exe.to_string(),
            version,
            publisher: None,
            size_mb: library::size_mb_of(path),
            pinned: false,
            added_at: now_ms(),
            last_opened: None,
        });
        changed = true;
    }
    if changed {
        save(&hub.dir, apps.as_slice())?;
    }
    Ok(changed)
}

#[tauri::command]
fn library_pin(hub: State<Hub>, id: String, pinned: bool) -> Result<(), String> {
    let mut apps = lock_apps(&hub)?;
    let app = apps
        .iter_mut()
        .find(|a| a.id == id)
        .ok_or_else(|| "这条记录已经不在了。".to_string())?;
    app.pinned = pinned;
    save(&hub.dir, apps.as_slice())
}

#[tauri::command]
fn library_remove(hub: State<Hub>, id: String) -> Result<(), String> {
    let mut apps = lock_apps(&hub)?;
    apps.retain(|a| a.id != id);
    save(&hub.dir, apps.as_slice())
}

#[tauri::command]
fn library_reveal(hub: State<Hub>, id: String) -> Result<(), String> {
    // 没有 id 时定位到数据目录本身，用于设置页的“打开数据目录”
    let target = if id.is_empty() {
        hub.dir.clone()
    } else {
        let apps = lock_apps(&hub)?;
        apps.iter()
            .find(|a| a.id == id)
            .map(|a| PathBuf::from(&a.exe))
            .ok_or_else(|| "这条记录已经不在了。".to_string())?
    };

    if !target.exists() {
        return Err("这个位置已经不存在了。".to_string());
    }

    #[cfg(windows)]
    {
        let mut command = Command::new("explorer");
        if id.is_empty() {
            command.arg(&target);
        } else {
            command.arg(format!("/select,{}", target.to_string_lossy()));
        }
        command.spawn().map_err(|e| format!("没能打开文件夹：{e}"))?;
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WindowState {
    maximized: bool,
}

#[tauri::command]
fn window_action(app: tauri::AppHandle, action: String) -> Result<WindowState, String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "找不到窗口。".to_string())?;

    let mut maximized = window.is_maximized().unwrap_or(false);
    match action.as_str() {
        "min" => window.minimize().map_err(|e| format!("没能收起窗口：{e}"))?,
        "close" => window.close().map_err(|e| format!("没能关闭窗口：{e}"))?,
        // 无边框窗口从最大化恢复时会被系统缩到最小尺寸，
        // 所以恢复时主动把尺寸放回设计尺寸并居中。
        "max" if maximized => {
            window.unmaximize().map_err(|e| format!("没能恢复窗口：{e}"))?;
            let _ = window.set_size(tauri::LogicalSize::new(1280.0, 820.0));
            let _ = window.center();
            maximized = false;
        }
        "max" => {
            window.maximize().map_err(|e| format!("没能放大窗口：{e}"))?;
            maximized = true;
        }
        other => return Err(format!("不认识的窗口操作：{other}")),
    }

    Ok(WindowState { maximized })
}

#[tauri::command]
async fn series_list() -> Result<Vec<SeriesProduct>, String> {
    series::list().await
}

#[tauri::command]
async fn series_download(
    app: tauri::AppHandle,
    hub: State<'_, Hub>,
    key: String,
    name: String,
    url: String,
    filename: String,
) -> Result<String, String> {
    series::download(app, hub.dir.clone(), key, name, url, filename).await
}

#[tauri::command]
fn series_open(target: String) -> Result<(), String> {
    series::open(&target)
}

#[tauri::command]
async fn lumen_next_info(hub: State<'_, Hub>) -> Result<LumenNextInfo, String> {
    Ok(lumen_next::info(hub.dir.clone()).await)
}

#[tauri::command]
async fn lumen_next_readme(hub: State<'_, Hub>) -> Result<String, String> {
    Ok(lumen_next::readme(hub.dir.clone()).await)
}

#[tauri::command]
async fn lumen_next_download(
    app: tauri::AppHandle,
    hub: State<'_, Hub>,
) -> Result<String, String> {
    lumen_next::download(app, hub.dir.clone()).await
}

#[tauri::command]
async fn lumen_next_install(
    app: tauri::AppHandle,
    hub: State<'_, Hub>,
    path: String,
) -> Result<LumenNextInfo, String> {
    let info = lumen_next::install(app, hub.dir.clone(), path).await?;
    if info.installed {
        let version = if info.installed_version.is_empty() {
            info.version.clone()
        } else {
            info.installed_version.clone()
        };
        let _ = remember_installed(&hub, &info.name, &info.install_path, &version);
    }
    Ok(info)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app: &mut tauri::App| {
            let dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| PathBuf::from("."));
            let _ = std::fs::create_dir_all(&dir);
            let apps = load(&dir);
            app.manage(Hub {
                dir,
                apps: Mutex::new(apps),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            hub_env,
            library_list,
            library_scan,
            library_pick,
            library_add,
            library_launch,
            library_pin,
            library_remove,
            library_reveal,
            series_list,
            series_download,
            series_open,
            lumen_next_info,
            lumen_next_readme,
            lumen_next_download,
            lumen_next_install,
            catalog::catalog_list,
            catalog::catalog_download,
            catalog::catalog_install,
            window_action
        ])
        .run(tauri::generate_context!())
        .expect("NovaLink Hub 启动失败");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_hub(tag: &str) -> Hub {
        let dir = std::env::temp_dir().join(format!("novalink-hub-test-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Hub {
            dir,
            apps: Mutex::new(Vec::new()),
        }
    }

    #[test]
    fn remember_installed_adds_then_updates_version() {
        let hub = temp_hub("remember");
        let exe = hub.dir.join("NovaLink Lumen Next.exe");
        std::fs::write(&exe, b"MZ").unwrap();
        let exe_str = exe.to_string_lossy().to_string();

        // 第一次安装：加进库，版本号写进去，并落盘
        assert!(remember_installed(&hub, "NovaLink Lumen Next", &exe_str, "0.1.4").unwrap());
        let apps = hub.apps.lock().unwrap().clone();
        assert_eq!(apps.len(), 1);
        assert_eq!(apps[0].name, "NovaLink Lumen Next");
        assert_eq!(apps[0].version.as_deref(), Some("0.1.4"));
        assert!(!apps[0].pinned);
        assert_eq!(apps[0].id, id_for(&exe_str));
        assert_eq!(load(&hub.dir).len(), 1);

        // 再装同版本：不重复添加
        assert!(!remember_installed(&hub, "NovaLink Lumen Next", &exe_str, "0.1.4").unwrap());
        assert_eq!(hub.apps.lock().unwrap().len(), 1);

        // 更新到新版本：同一条记录改版本号，不新增
        assert!(remember_installed(&hub, "NovaLink Lumen Next", &exe_str, "0.1.5").unwrap());
        let apps = hub.apps.lock().unwrap().clone();
        assert_eq!(apps.len(), 1);
        assert_eq!(apps[0].version.as_deref(), Some("0.1.5"));
        assert_eq!(load(&hub.dir)[0].version.as_deref(), Some("0.1.5"));

        // 安装器没真装上（路径不存在）：什么都不加
        let ghost = hub.dir.join("nope.exe").to_string_lossy().to_string();
        assert!(!remember_installed(&hub, "Ghost", &ghost, "1.0").unwrap());
        assert_eq!(hub.apps.lock().unwrap().len(), 1);

        let _ = std::fs::remove_dir_all(&hub.dir);
    }
}
