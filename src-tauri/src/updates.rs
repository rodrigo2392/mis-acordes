use crate::{error, AppService, Reply};
use mis_acordes_core::updates::{self, UpdateRelease};
use serde::Serialize;
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{Emitter, State};

#[derive(Clone, Serialize)]
pub struct UpdateStatus {
    sequence: u64,
    current_version: String,
    phase: String,
    release: Option<UpdateRelease>,
    downloaded_bytes: u64,
    error: Option<String>,
}

pub struct Updater {
    directory: PathBuf,
    status: Mutex<UpdateStatus>,
    operation: Mutex<()>,
}

impl Updater {
    pub fn new(root: &std::path::Path) -> Self {
        let directory = root.join("updates");
        // Interrupted process exits can leave an incomplete temporary file.
        if let Ok(files) = std::fs::read_dir(&directory) {
            for entry in files.flatten() {
                if entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with(".mis-acordes-update-")
                    && entry.file_type().is_ok_and(|kind| kind.is_file())
                    && entry
                        .metadata()
                        .ok()
                        .and_then(|metadata| metadata.modified().ok())
                        .and_then(|modified| modified.elapsed().ok())
                        .is_some_and(|age| age > Duration::from_secs(24 * 60 * 60))
                {
                    let _ = std::fs::remove_file(entry.path());
                }
            }
        }
        Self {
            directory,
            operation: Mutex::new(()),
            status: Mutex::new(UpdateStatus {
                sequence: 0,
                current_version: env!("CARGO_PKG_VERSION").into(),
                phase: "idle".into(),
                release: None,
                downloaded_bytes: 0,
                error: None,
            }),
        }
    }

    fn snapshot(&self) -> UpdateStatus {
        self.status.lock().expect("update status").clone()
    }
    fn publish(
        &self,
        app: &tauri::AppHandle,
        edit: impl FnOnce(&mut UpdateStatus),
    ) -> UpdateStatus {
        let status = {
            let mut status = self.status.lock().expect("update status");
            edit(&mut status);
            status.sequence += 1;
            status.clone()
        };
        let _ = app.emit("update-status", &status);
        status
    }
}

#[tauri::command]
pub fn get_update_status(updater: State<'_, Arc<Updater>>) -> UpdateStatus {
    updater.snapshot()
}

fn online(service: &AppService) -> Reply<()> {
    if service.store.settings().map_err(error)?.offline {
        return Err("Desactiva «Sin conexión» para buscar o descargar actualizaciones.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn check_app_updates(
    app: tauri::AppHandle,
    updater: State<'_, Arc<Updater>>,
    service: State<'_, AppService>,
) -> Reply<UpdateStatus> {
    let updater = updater.inner().clone();
    let service = service.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        online(&service)?;
        let Ok(_operation) = updater.operation.try_lock() else {
            return Ok(updater.snapshot());
        };
        let prior = updater.snapshot();
        updater.publish(&app, |status| {
            status.phase = "checking".into();
            status.error = None;
        });
        let platform = if cfg!(target_os = "windows") {
            "win32"
        } else if cfg!(target_os = "macos") {
            "darwin"
        } else {
            "linux"
        };
        let arch = if cfg!(target_arch = "x86_64") {
            "x64"
        } else if cfg!(target_arch = "aarch64") {
            "arm64"
        } else {
            "unsupported"
        };
        let result = updates::latest_release(env!("CARGO_PKG_VERSION"), platform, arch, || {
            online(&service).is_ok()
        });
        Ok(updater.publish(&app, |status| {
            match result.and_then(|release| {
                online(&service).map_err(anyhow::Error::msg)?;
                Ok(release)
            }) {
                Ok(release) => {
                    let already_ready =
                        release
                            .as_ref()
                            .zip(prior.release.as_ref())
                            .is_some_and(|(next, old)| {
                                prior.phase == "ready"
                                    && next.version == old.version
                                    && next.sha256 == old.sha256
                                    && updates::archive_path(&updater.directory, next)
                                        .is_ok_and(|file| file.is_file())
                            });
                    status.phase = if already_ready {
                        "ready"
                    } else if release.is_some() {
                        "available"
                    } else {
                        "idle"
                    }
                    .into();
                    status.downloaded_bytes = if already_ready {
                        prior.downloaded_bytes
                    } else {
                        0
                    };
                    status.release = release;
                }
                Err(failure) => {
                    status.phase = "error".into();
                    status.error = Some(format!("No se pudo buscar la actualización: {failure}"));
                }
            }
        }))
    })
    .await
    .map_err(error)?
}

#[tauri::command]
pub async fn download_app_update(
    automatic: bool,
    app: tauri::AppHandle,
    updater: State<'_, Arc<Updater>>,
    service: State<'_, AppService>,
) -> Reply<UpdateStatus> {
    let updater = updater.inner().clone();
    let service = service.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        online(&service)?;
        let Ok(_operation) = updater.operation.try_lock() else {
            return Ok(updater.snapshot());
        };
        let release = updater
            .snapshot()
            .release
            .ok_or("Busca una nueva versión antes de descargar.")?;
        let allowed = || {
            service.store.settings().is_ok_and(|settings| {
                !settings.offline && (!automatic || settings.auto_download_updates)
            })
        };
        if !allowed() {
            return Err("Las descargas automáticas están deshabilitadas.".into());
        }
        updater.publish(&app, |status| {
            status.phase = "downloading".into();
            status.downloaded_bytes = 0;
            status.error = None;
        });
        let last_progress = Mutex::new(Instant::now());
        let result = updates::download_release(&updater.directory, &release, allowed, |bytes| {
            let mut last = last_progress.lock().expect("update progress");
            if last.elapsed() >= Duration::from_millis(150) {
                *last = Instant::now();
                updater.publish(&app, |status| status.downloaded_bytes = bytes);
            }
        });
        Ok(updater.publish(&app, |status| match result {
            Ok(_) => {
                status.phase = "ready".into();
                status.downloaded_bytes = release.size;
            }
            Err(failure) => {
                status.phase = "error".into();
                status.error = Some(format!("No se pudo descargar la actualización: {failure}"));
            }
        }))
    })
    .await
    .map_err(error)?
}

#[tauri::command]
pub fn open_update_folder(updater: State<'_, Arc<Updater>>) -> Reply<()> {
    let status = updater.snapshot();
    if status.phase != "ready" {
        return Err("Todavía no hay una actualización descargada.".into());
    }
    let directory = updater.directory.canonicalize().map_err(error)?;
    #[cfg(target_os = "windows")]
    let mut command = {
        use std::os::windows::process::CommandExt;
        let system = std::env::var_os("SystemRoot").ok_or("No se encontró Windows.")?;
        let mut command = std::process::Command::new(PathBuf::from(system).join("explorer.exe"));
        command.creation_flags(0x08000000);
        command
    };
    #[cfg(target_os = "macos")]
    let mut command = std::process::Command::new("/usr/bin/open");
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let mut command = std::process::Command::new("xdg-open");
    command.arg(directory).spawn().map_err(error)?;
    Ok(())
}
