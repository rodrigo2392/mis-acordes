use anyhow::{ensure, Context, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    io::{Read, Write},
    path::{Path, PathBuf},
    time::Duration,
};

pub const RELEASE_API: &str =
    "https://api.github.com/repos/rodrigo2392/mis-acordes/releases/latest";
const MAX_ASSET_BYTES: u64 = 2 * 1024 * 1024 * 1024;

async fn while_online<T>(
    future: impl std::future::Future<Output = Result<T, reqwest::Error>>,
    allowed: &impl Fn() -> bool,
) -> Result<T> {
    tokio::pin!(future);
    loop {
        ensure!(
            allowed(),
            "Descarga pausada: comprueba Sin conexión y los ajustes de actualización."
        );
        tokio::select! {
            result = &mut future => return Ok(result?),
            _ = tokio::time::sleep(Duration::from_millis(200)) => {}
        }
    }
}

struct OnlineReader<'a, F> {
    runtime: tokio::runtime::Runtime,
    response: reqwest::Response,
    pending: std::io::Cursor<Vec<u8>>,
    allowed: &'a F,
}

impl<F: Fn() -> bool> Read for OnlineReader<'_, F> {
    fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
        if buffer.is_empty() {
            return Ok(0);
        }
        loop {
            let count = self.pending.read(buffer)?;
            if count > 0 {
                return Ok(count);
            }
            let chunk = self
                .runtime
                .block_on(while_online(self.response.chunk(), self.allowed))
                .map_err(std::io::Error::other)?;
            match chunk {
                Some(bytes) => self.pending = std::io::Cursor::new(bytes.to_vec()),
                None => return Ok(0),
            }
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateRelease {
    pub version: String,
    pub asset_name: String,
    pub size: u64,
    pub sha256: String,
    pub url: String,
}

pub fn select_release(
    json: &str,
    current: &str,
    platform: &str,
    arch: &str,
) -> Result<Option<UpdateRelease>> {
    #[derive(Deserialize)]
    struct Asset {
        name: String,
        size: u64,
        digest: Option<String>,
        browser_download_url: String,
    }
    #[derive(Deserialize)]
    struct Release {
        tag_name: String,
        draft: bool,
        prerelease: bool,
        assets: Vec<Asset>,
    }
    let release: Release =
        serde_json::from_str(json).context("GitHub devolvió una versión no válida.")?;
    let tag = &release.tag_name;
    let version = semver::Version::parse(tag.strip_prefix('v').unwrap_or(tag))?;
    if release.draft
        || release.prerelease
        || !version.pre.is_empty()
        || version.cmp_precedence(&semver::Version::parse(current)?) != std::cmp::Ordering::Greater
    {
        return Ok(None);
    }
    let extension = match platform {
        "win32" => "zip",
        "linux" | "darwin" => "tar.gz",
        _ => return Ok(None),
    };
    if !matches!(arch, "x64" | "arm64") {
        return Ok(None);
    }
    let name = format!("mis-acordes-{platform}-{arch}.{extension}");
    let Some(asset) = release.assets.into_iter().find(|asset| asset.name == name) else {
        return Ok(None);
    };
    let expected_url =
        format!("https://github.com/rodrigo2392/mis-acordes/releases/download/{tag}/{name}");
    ensure!(
        asset.browser_download_url == expected_url,
        "El paquete no pertenece al repositorio de Mis Acordes."
    );
    ensure!(
        asset.size > 0 && asset.size <= MAX_ASSET_BYTES,
        "Tamaño de actualización no válido."
    );
    let hash = asset
        .digest
        .as_deref()
        .and_then(|value| value.strip_prefix("sha256:"))
        .unwrap_or("");
    ensure!(
        hash.len() == 64 && hash.bytes().all(|byte| byte.is_ascii_hexdigit()),
        "La actualización no tiene una verificación SHA-256 válida."
    );
    Ok(Some(UpdateRelease {
        version: version.to_string(),
        asset_name: name,
        size: asset.size,
        sha256: hash.to_ascii_lowercase(),
        url: expected_url,
    }))
}

pub fn archive_path(directory: &Path, release: &UpdateRelease) -> Result<PathBuf> {
    semver::Version::parse(&release.version)?;
    ensure!(
        release.asset_name.starts_with("mis-acordes-")
            && !release.asset_name.contains(['/', '\\', ':'])
            && !release.asset_name.contains(".."),
        "Nombre de paquete no válido."
    );
    Ok(directory.join(format!("{}-{}", release.version, release.asset_name)))
}

pub fn store_download(
    mut input: impl Read,
    directory: &Path,
    release: &UpdateRelease,
    allowed: impl Fn() -> bool,
    progress: impl Fn(u64),
) -> Result<PathBuf> {
    ensure!(
        allowed(),
        "Descarga pausada: comprueba Sin conexión y los ajustes de actualización."
    );
    let destination = archive_path(directory, release)?;
    std::fs::create_dir_all(directory)?;
    let mut file = tempfile::Builder::new()
        .prefix(".mis-acordes-update-")
        .tempfile_in(directory)?;
    let mut hash = Sha256::new();
    let mut bytes = 0;
    let mut buffer = [0; 128 * 1024];
    loop {
        ensure!(
            allowed(),
            "Descarga pausada: comprueba Sin conexión y los ajustes de actualización."
        );
        let count = input.read(&mut buffer)?;
        if count == 0 {
            break;
        }
        bytes += count as u64;
        ensure!(
            bytes <= release.size,
            "El paquete supera el tamaño publicado."
        );
        hash.update(&buffer[..count]);
        file.write_all(&buffer[..count])?;
        progress(bytes);
    }
    ensure!(
        allowed(),
        "Descarga pausada: comprueba Sin conexión y los ajustes de actualización."
    );
    ensure!(
        bytes == release.size,
        "Descarga incompleta; vuelve a intentarlo."
    );
    ensure!(
        format!("{:x}", hash.finalize()) == release.sha256,
        "Falló la verificación SHA-256; vuelve a descargar."
    );
    file.flush()?;
    file.as_file().sync_all()?;
    file.persist(&destination)?;
    Ok(destination)
}

fn github_redirect(url: &reqwest::Url) -> bool {
    url.scheme() == "https"
        && matches!(
            url.host_str(),
            Some(
                "github.com"
                    | "api.github.com"
                    | "release-assets.githubusercontent.com"
                    | "objects.githubusercontent.com"
            )
        )
}

fn client(timeout: Duration) -> Result<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .user_agent(concat!("Mis-Acordes/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(15))
        .timeout(timeout)
        .https_only(true)
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 5 || !github_redirect(attempt.url()) {
                attempt.error("Redirección de actualización no permitida")
            } else {
                attempt.follow()
            }
        }))
        .build()?)
}

pub fn latest_release(
    current: &str,
    platform: &str,
    arch: &str,
    allowed: impl Fn() -> bool,
) -> Result<Option<UpdateRelease>> {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?;
    let response = runtime.block_on(async {
        ensure!(allowed(), "Las consultas están pausadas.");
        let request = client(Duration::from_secs(25))?
            .get(RELEASE_API)
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .send();
        while_online(request, &allowed).await
    })?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    let mut json = String::new();
    OnlineReader {
        runtime,
        response: response.error_for_status()?,
        pending: std::io::Cursor::new(Vec::new()),
        allowed: &allowed,
    }
    .take(1024 * 1024 + 1)
    .read_to_string(&mut json)?;
    ensure!(
        json.len() <= 1024 * 1024,
        "Respuesta de GitHub demasiado grande."
    );
    select_release(&json, current, platform, arch)
}

pub fn download_release(
    directory: &Path,
    release: &UpdateRelease,
    allowed: impl Fn() -> bool,
    progress: impl Fn(u64),
) -> Result<PathBuf> {
    ensure!(allowed(), "Las descargas están pausadas.");
    let destination = archive_path(directory, release)?;
    if destination.is_file() {
        let mut file = std::fs::File::open(&destination)?;
        let mut hash = Sha256::new();
        let mut bytes = 0;
        let mut buffer = [0; 128 * 1024];
        loop {
            ensure!(allowed(), "Las descargas están pausadas.");
            let count = file.read(&mut buffer)?;
            if count == 0 {
                break;
            }
            bytes += count as u64;
            hash.update(&buffer[..count]);
        }
        if bytes == release.size && format!("{:x}", hash.finalize()) == release.sha256 {
            return Ok(destination);
        }
    }
    ensure!(allowed(), "Las descargas están pausadas.");
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?;
    let response = runtime
        .block_on(async {
            ensure!(allowed(), "Las descargas están pausadas.");
            let request = client(Duration::from_secs(3600))?.get(&release.url).send();
            while_online(request, &allowed).await
        })?
        .error_for_status()?;
    if let Some(size) = response.content_length() {
        ensure!(
            size == release.size,
            "El tamaño de GitHub no coincide con el paquete."
        );
    }
    let reader = OnlineReader {
        runtime,
        response,
        pending: std::io::Cursor::new(Vec::new()),
        allowed: &allowed,
    };
    store_download(reader, directory, release, &allowed, progress)
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};
    use std::io::Cursor;

    fn metadata(version: &str) -> String {
        serde_json::json!({"tag_name": version, "draft": false, "prerelease": false,
            "assets": [{"name":"mis-acordes-win32-x64.zip", "size":3,
                "digest":format!("sha256:{:x}", Sha256::digest(b"abc")),
                "browser_download_url":format!("https://github.com/rodrigo2392/mis-acordes/releases/download/{version}/mis-acordes-win32-x64.zip")}]}).to_string()
    }

    fn release() -> UpdateRelease {
        UpdateRelease {
            version: "0.2.0".into(),
            asset_name: "mis-acordes-win32-x64.zip".into(),
            size: 3,
            sha256: format!("{:x}", Sha256::digest(b"abc")),
            url: String::new(),
        }
    }

    #[test]
    fn newer_stable_release_selects_the_exact_platform_asset() {
        let found = select_release(&metadata("v0.10.0"), "0.2.0", "win32", "x64")
            .unwrap()
            .unwrap();
        assert_eq!(found.version, "0.10.0");
        assert_eq!(found.asset_name, "mis-acordes-win32-x64.zip");
        assert!(
            select_release(&metadata("v0.10.0"), "0.2.0", "darwin", "arm64")
                .unwrap()
                .is_none()
        );
    }
    #[test]
    fn same_older_prerelease_and_draft_do_not_trigger_updates() {
        for tag in ["v0.2.0", "v0.1.9", "v0.3.0-beta.1"] {
            assert!(select_release(&metadata(tag), "0.2.0", "win32", "x64")
                .unwrap()
                .is_none());
        }
        for field in ["draft", "prerelease"] {
            let mut json: serde_json::Value = serde_json::from_str(&metadata("v0.3.0")).unwrap();
            json[field] = true.into();
            assert!(select_release(&json.to_string(), "0.2.0", "win32", "x64")
                .unwrap()
                .is_none());
        }
    }
    #[test]
    fn untrusted_asset_or_missing_digest_is_rejected() {
        for (field, value) in [
            ("browser_download_url", "https://evil.example/update.zip"),
            (
                "browser_download_url",
                "https://github.com/other/repo/releases/download/v0.3.0/mis-acordes-win32-x64.zip",
            ),
            ("digest", ""),
            ("digest", "sha256:123"),
        ] {
            let mut json: serde_json::Value = serde_json::from_str(&metadata("v0.3.0")).unwrap();
            json["assets"][0][field] = value.into();
            assert!(select_release(&json.to_string(), "0.2.0", "win32", "x64").is_err());
        }
    }
    #[test]
    fn only_complete_verified_archives_are_kept() {
        let dir = tempfile::tempdir().unwrap();
        let file =
            store_download(Cursor::new(b"abc"), dir.path(), &release(), || true, |_| {}).unwrap();
        assert_eq!(std::fs::read(file).unwrap(), b"abc");
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    }
    #[test]
    fn damaged_short_oversized_and_cancelled_downloads_leave_no_files() {
        for (bytes, allowed) in [
            (b"bad".as_slice(), true),
            (b"ab".as_slice(), true),
            (b"abcd".as_slice(), true),
            (b"abc".as_slice(), false),
        ] {
            let dir = tempfile::tempdir().unwrap();
            assert!(store_download(
                Cursor::new(bytes),
                dir.path(),
                &release(),
                || allowed,
                |_| {}
            )
            .is_err());
            assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
        }
    }
    #[test]
    fn switching_offline_during_transfer_removes_partial_file() {
        let dir = tempfile::tempdir().unwrap();
        let online = std::cell::Cell::new(true);
        assert!(store_download(
            Cursor::new(b"abc"),
            dir.path(),
            &release(),
            || online.get(),
            |_| online.set(false)
        )
        .is_err());
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
    }

    #[test]
    #[ignore = "Descarga el paquete público completo desde GitHub; requiere conexión."]
    fn real_github_package_download_and_verified_cache() {
        let dir = tempfile::tempdir().unwrap();
        let release = latest_release("0.0.0", "win32", "x64", || true)
            .unwrap()
            .expect("release pública Windows");
        let file = download_release(dir.path(), &release, || true, |_| {}).unwrap();
        assert_eq!(std::fs::metadata(&file).unwrap().len(), release.size);
        let cached = download_release(
            dir.path(),
            &release,
            || true,
            |_| panic!("La caché verificada no necesita redescargarse"),
        )
        .unwrap();
        assert_eq!(cached, file);
        println!(
            "GitHub download verified: version={} bytes={} sha256={}",
            release.version, release.size, release.sha256
        );
    }

    #[test]
    fn build_metadata_does_not_turn_the_same_version_into_an_update() {
        assert!(
            select_release(&metadata("v0.2.0+build2"), "0.2.0+build1", "win32", "x64")
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn offline_cancels_a_stalled_network_future_without_waiting_for_http_timeout() {
        use std::sync::{
            atomic::{AtomicBool, Ordering},
            Arc,
        };
        let online = Arc::new(AtomicBool::new(true));
        let flag = online.clone();
        let switch = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(20));
            flag.store(false, Ordering::SeqCst);
        });
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let outcome = runtime.block_on(async {
            tokio::time::timeout(
                Duration::from_secs(1),
                while_online(
                    std::future::pending::<Result<(), reqwest::Error>>(),
                    &|| online.load(Ordering::SeqCst),
                ),
            )
            .await
        });
        switch.join().unwrap();
        assert!(outcome.is_ok(), "Debe cancelar antes del timeout HTTP");
        assert!(outcome.unwrap().is_err());
    }

    #[test]
    fn offline_closes_a_stalled_http_body_and_removes_its_temporary_file() {
        use std::sync::{
            atomic::{AtomicBool, Ordering},
            mpsc, Arc,
        };
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = server.local_addr().unwrap();
        let (finish, finished) = mpsc::channel();
        let worker = std::thread::spawn(move || {
            let (mut socket, _) = server.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let mut request = [0; 4096];
            socket.read(&mut request).unwrap();
            socket
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 3\r\n\r\n")
                .unwrap();
            socket.flush().unwrap();
            let _ = finished.recv_timeout(Duration::from_secs(3));
        });
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let response = runtime
            .block_on(
                reqwest::Client::new()
                    .get(format!("http://{address}/fixture"))
                    .send(),
            )
            .unwrap();
        let online = Arc::new(AtomicBool::new(true));
        let flag = online.clone();
        let switch = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(20));
            flag.store(false, Ordering::SeqCst);
        });
        let allowed = || online.load(Ordering::SeqCst);
        let reader = OnlineReader {
            runtime,
            response,
            pending: std::io::Cursor::new(Vec::new()),
            allowed: &allowed,
        };
        let dir = tempfile::tempdir().unwrap();
        let start = std::time::Instant::now();
        let result = store_download(reader, dir.path(), &release(), &allowed, |_| {});
        let elapsed = start.elapsed();
        let _ = finish.send(());
        switch.join().unwrap();
        worker.join().unwrap();
        assert!(result.is_err());
        assert!(
            elapsed < Duration::from_secs(1),
            "El socket debe cancelarse pronto"
        );
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
    }
}
