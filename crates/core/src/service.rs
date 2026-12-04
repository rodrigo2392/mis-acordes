use crate::{chords, lyrics, media, separation, tablature, tempo};
use crate::{model::*, store::Store};
use anyhow::{Context, Result};
use std::{
    fs::{self, OpenOptions},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};

#[derive(Clone)]
struct ActiveJob {
    progress: Progress,
    cancel: Arc<AtomicBool>,
}
pub struct Service {
    pub store: Arc<Store>,
    active: Mutex<Option<ActiveJob>>,
    recovery_notice: Option<String>,
    _lock: std::fs::File,
}

impl Service {
    pub fn new(root: &Path, runtime: &Path) -> Result<Self> {
        std::fs::create_dir_all(root)?;
        let lock = OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(root.join("application.lock"))?;
        fs2::FileExt::try_lock_exclusive(&lock)
            .context("Esta biblioteca ya está abierta en otra instancia de Mis Acordes.")?;
        let store = Arc::new(Store::open(root)?);
        let mut settings = store.settings()?;
        if transcription_thread_limit().is_some() {
            settings.threads = effective_transcription_threads(settings.threads);
        }
        for (target, name) in [
            (&mut settings.ffmpeg_path, "ffmpeg"),
            (&mut settings.ffprobe_path, "ffprobe"),
            (&mut settings.whisper_path, "whisper-cli"),
            (&mut settings.ytdlp_path, "yt-dlp"),
            (&mut settings.deno_path, "deno"),
        ] {
            if target.is_empty() || !Path::new(target).is_file() {
                if let Some(found) = find_tool(runtime, name) {
                    *target = found.to_string_lossy().into_owned();
                }
            }
        }
        if settings.model_path.is_empty()
            || lyrics::validate_model(Path::new(&settings.model_path)).is_err()
        {
            for path in [
                root.join("models/ggml-small.bin"),
                runtime.join("models/ggml-small.bin"),
                runtime
                    .parent()
                    .unwrap_or(runtime)
                    .join("models/ggml-small.bin"),
            ] {
                if lyrics::validate_model(&path).is_ok() {
                    settings.model_path = path.to_string_lossy().into_owned();
                    break;
                }
            }
        }
        if settings.separator_path.is_empty() || !Path::new(&settings.separator_path).is_dir() {
            let bundled = runtime.join("separator");
            if bundled.join("manifest.json").is_file() {
                settings.separator_path = bundled.to_string_lossy().into_owned();
            }
        }
        store.save_settings(&settings)?;
        if settings.tablature_path.is_empty() || !Path::new(&settings.tablature_path).is_dir() {
            let bundled = runtime.join("tablature");
            if bundled.join("manifest.json").is_file() {
                settings.tablature_path = bundled.to_string_lossy().into_owned();
                store.save_settings(&settings)?;
            }
        }
        let pending = root.join("pending-job.json");
        let recovery_notice = recover_interrupted(&store, &pending);
        Ok(Self {
            store,
            active: Mutex::new(None),
            recovery_notice,
            _lock: lock,
        })
    }

    pub fn begin_job(&self, id: &str) -> Result<Progress> {
        let mut active = self
            .active
            .lock()
            .map_err(|_| anyhow::anyhow!("No se pudo reservar el análisis."))?;
        self.store.load_song(id)?;
        anyhow::ensure!(
            active.is_none(),
            "Ya hay un análisis en curso. Espera o cancélalo antes de iniciar otro."
        );
        let progress = Progress {
            job_id: uuid::Uuid::new_v4().to_string(),
            song_id: id.into(),
            stage: "queued".into(),
            fraction: 0.0,
            message: "Preparando el análisis local".into(),
        };
        std::fs::write(
            self.store.root.join("pending-job.json"),
            serde_json::to_vec(&progress)?,
        )?;
        *active = Some(ActiveJob {
            progress: progress.clone(),
            cancel: Arc::new(AtomicBool::new(false)),
        });
        Ok(progress)
    }

    fn claim_job(&self, job_id: &str) -> Result<ActiveJob> {
        let mut active = self
            .active
            .lock()
            .map_err(|_| anyhow::anyhow!("No se pudo abrir el trabajo."))?;
        let job = active
            .as_mut()
            .filter(|job| job.progress.job_id == job_id && job.progress.stage == "queued")
            .context("El trabajo ya se abrió o dejó de estar activo.")?;
        job.progress.stage = "preparing".into();
        Ok(job.clone())
    }

    fn emit_progress(
        &self,
        job: &ActiveJob,
        stage: &str,
        fraction: f32,
        message: &str,
        callback: &dyn Fn(Progress),
    ) {
        let progress = Progress {
            job_id: job.progress.job_id.clone(),
            song_id: job.progress.song_id.clone(),
            stage: stage.into(),
            fraction,
            message: message.into(),
        };
        if let Ok(mut active) = self.active.lock() {
            if let Some(current) = active.as_mut() {
                if current.progress.job_id == progress.job_id {
                    current.progress = progress.clone();
                }
            }
        }
        callback(progress);
    }

    fn local_playback(&self, song: &SongDocument) -> Result<PathBuf> {
        anyhow::ensure!(
            song.audio_path.is_some(),
            "Analiza la canción para preparar su audio local."
        );
        let song_dir = self.store.song_dir(&song.id)?;
        let playback = self
            .store
            .root
            .canonicalize()?
            .join("songs")
            .join(
                song_dir
                    .file_name()
                    .context("La canción no tiene una carpeta válida.")?,
            )
            .join("playback.wav");
        anyhow::ensure!(
            playback
                .canonicalize()
                .context("No se encontró el audio local.")?
                == playback
                && playback.is_file(),
            "El audio local está enlazado fuera de su carpeta."
        );
        Ok(playback)
    }

    fn separation_cache_dir(&self, create: bool) -> Result<PathBuf> {
        let mut directory = self.store.root.canonicalize()?;
        for name in ["cache", "separation"] {
            directory.push(name);
            if create {
                match fs::create_dir(&directory) {
                    Ok(()) => (),
                    Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => (),
                    Err(error) => return Err(error.into()),
                }
            }
            anyhow::ensure!(
                directory
                    .canonicalize()
                    .context("No se encuentra la caché local de pistas.")?
                    == directory
                    && directory.is_dir(),
                "La caché de pistas está enlazada fuera de la biblioteca."
            );
        }
        Ok(directory)
    }

    pub fn estimate_tempo(&self, id: &str) -> Result<tempo::TempoEstimate> {
        let song = self.store.load_song(id)?;
        tempo::estimate(&self.local_playback(&song)?)
    }

    pub fn stem_tracks(&self, id: &str) -> Result<Vec<separation::StemTrack>> {
        let song = self.store.load_song(id)?;
        let separation = &song.analysis["separation"];
        let identity = separation.get("practice").unwrap_or(separation);
        anyhow::ensure!(
            identity.get("cache_key").is_some(),
            "Las pistas aún no están preparadas para este audio."
        );
        separation::playback_tracks(
            &self.local_playback(&song)?,
            &self.separation_cache_dir(false)?,
            identity,
        )
    }

    pub fn run_stem_job(&self, job_id: &str, callback: &dyn Fn(Progress)) -> Result<SongDocument> {
        let job = self.claim_job(job_id)?;
        let _release = JobRelease {
            service: self,
            id: job_id.into(),
        };
        let emit = |stage: &str, fraction: f32, message: &str| {
            self.emit_progress(&job, stage, fraction, message, callback);
        };
        let result = (|| {
            job.check_cancelled()?;
            let song = self.store.load_song(&job.progress.song_id)?;
            let playback = self.local_playback(&song)?;
            let settings = self.store.settings()?;
            emit(
                "separating",
                0.20,
                "Preparando las cuatro pistas · CPU local",
            );
            job.check_cancelled()?;
            let prepared = separation::prepare(
                Path::new(&settings.separator_path),
                &playback,
                &self.separation_cache_dir(true)?,
                settings.threads,
                &job.cancel,
            )?;
            emit("saving", 0.94, "Guardando las pistas preparadas");
            job.check_cancelled()?;
            self.store.save_stem_info(
                &song.id,
                song.revision,
                practice_stem_metadata(prepared.metadata, Some(job_id)),
            )
        })();
        match &result {
            Ok(_) => emit("completed", 1.0, "Pistas locales listas"),
            Err(error) => emit(job.failure_stage(), 0.0, &format!("{error:#}")),
        }
        result
    }

    pub fn run_tablature_job(
        &self,
        job_id: &str,
        expected: u64,
        range: Option<(u64, u64)>,
        callback: &dyn Fn(Progress),
    ) -> Result<SongDocument> {
        let job = self.claim_job(job_id)?;
        let _release = JobRelease {
            service: self,
            id: job_id.into(),
        };
        let emit = |stage: &str, fraction: f32, message: &str| {
            self.emit_progress(&job, stage, fraction, message, callback)
        };
        let result = (|| {
            job.check_cancelled()?;
            let song = self.store.load_song(&job.progress.song_id)?;
            anyhow::ensure!(
                song.tablature_revision == expected,
                "La tablatura cambió antes de iniciar el análisis."
            );
            let playback = self.local_playback(&song)?;
            let song_dir = playback
                .parent()
                .context("La canción no tiene una carpeta válida.")?;
            let settings = self.store.settings()?;
            emit(
                "tablature",
                0.1,
                if range.is_some() {
                    "Generando la tablatura del tramo A–B · CPU local"
                } else {
                    "Detectando solos y generando tablaturas · CPU local"
                },
            );
            let mut prepared = tablature::prepare(
                Path::new(&settings.tablature_path),
                &playback,
                song_dir,
                range,
                song.duration_ms,
                settings.threads,
                &job.cancel,
            )?;
            prepared.document.metadata["input_source_sha256"] =
                song.analysis["source_sha256"].clone();
            job.check_cancelled()?;
            emit("saving", 0.95, "Guardando la tablatura experimental");
            let target = song_dir.join(format!("tablature-{job_id}"));
            let published = prepared.document.guitar_sha256.is_some();
            if published {
                anyhow::ensure!(!target.exists(), "La carpeta de guitarra ya existe.");
                std::fs::rename(prepared.directory.path(), &target)?;
                prepared.document.guitar_file = Some(format!("tablature-{job_id}/guitar.wav"));
            }
            let result = (|| {
                job.check_cancelled()?;
                self.store
                    .save_tablature_analysis(&song.id, expected, prepared.document)
            })();
            if result.is_err() && published {
                let _ = remove_owned_directory(song_dir, &target);
            }
            result
        })();
        match &result {
            Ok(song) => emit(
                "completed",
                1.0,
                if song
                    .tablature
                    .as_ref()
                    .is_some_and(|d| d.original.regions.is_empty())
                {
                    "No se detectaron solos. Puedes elegir un tramo A–B."
                } else {
                    "Tablatura experimental guardada"
                },
            ),
            Err(e) => emit(job.failure_stage(), 0.0, &format!("{e:#}")),
        }
        result
    }
    pub fn tablature_audio(&self, id: &str) -> Result<PathBuf> {
        let song = self.store.load_song(id)?;
        let doc = song
            .tablature
            .as_ref()
            .context("Genera primero la tablatura.")?;
        let playback = self.local_playback(&song)?;
        anyhow::ensure!(
            separation::file_hash(&playback)? == doc.source_sha256,
            "La tablatura no corresponde al audio actual."
        );
        tablature::guitar_path(playback.parent().unwrap(), doc)
    }

    pub fn run_job(
        &self,
        job_id: &str,
        with_lyrics: bool,
        callback: &dyn Fn(Progress),
    ) -> Result<SongDocument> {
        let job = self.claim_job(job_id)?;
        let _release = JobRelease {
            service: self,
            id: job_id.into(),
        };
        let emit = |stage: &str, fraction: f32, message: &str| {
            self.emit_progress(&job, stage, fraction, message, callback);
        };
        let check = || job.check_cancelled();
        let result = (|| {
            check()?;
            let song = self.store.load_song(&job.progress.song_id)?;
            let settings = self.store.settings()?;
            let dir = self.store.song_dir(&song.id)?;
            let work = tempfile::Builder::new().prefix(".work-").tempdir_in(&dir)?;
            let source = dir.join("source");
            if !source.is_file() {
                anyhow::ensure!(
                    song.source.starts_with("https://"),
                    "No se encuentra la copia local de esta canción. Vuelve a importar el archivo."
                );
                anyhow::ensure!(
                    !settings.offline,
                    "El modo sin conexión está activo. Desactívalo para descargar de YouTube."
                );
                emit("downloading", 0.04, "Descargando el audio de YouTube");
                let downloaded = media::download(
                    Path::new(&settings.ytdlp_path),
                    Path::new(&settings.deno_path),
                    &song.source,
                    work.path(),
                    &job.cancel,
                )?;
                let staged_metadata = work.path().join("youtube.json");
                std::fs::write(&staged_metadata, serde_json::to_vec(&downloaded.metadata)?)?;
                std::fs::rename(staged_metadata, dir.join("youtube.json"))?;
                let hash = media::copy_with_hash(
                    &downloaded.path,
                    &source,
                    MAX_SOURCE_BYTES,
                    &job.cancel,
                )?;
                std::fs::write(dir.join("source.sha256"), hash)?;
            }
            let youtube = std::fs::read(dir.join("youtube.json"))
                .ok()
                .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
                .and_then(|value| media::youtube_metadata(&value, &song.source).ok());
            check()?;
            emit("preparing", 0.12, "Comprobando y preparando el audio");
            let probed = media::probe(
                Path::new(&settings.ffprobe_path),
                &source,
                work.path(),
                &job.cancel,
            )?;
            let needed = probed * 253 + 64 * 1024 * 1024;
            anyhow::ensure!(fs2::available_space(&dir)?>needed,"No hay espacio suficiente para preparar el audio (se necesitan aproximadamente {} MB).",needed/(1024*1024));
            let playback = work.path().join("playback.wav");
            let harmony = work.path().join("harmony.wav");
            media::convert(
                Path::new(&settings.ffmpeg_path),
                &source,
                &playback,
                44100,
                2,
                work.path(),
                &job.cancel,
            )?;
            let wav = hound::WavReader::open(&playback)?;
            let duration_ms = (wav.duration() as u64 * 1000 / wav.spec().sample_rate as u64).max(1);
            drop(wav);
            let mut warnings = vec![];
            let mut separated = None;
            let mut separation_info =
                serde_json::json!({"enabled":settings.separate_sources,"used":false});
            if settings.separate_sources {
                emit(
                    "separating",
                    0.20,
                    "Separando voz y acompañamiento · CPU local",
                );
                match self.separation_cache_dir(true).and_then(|cache| {
                    separation::prepare(
                        Path::new(&settings.separator_path),
                        &playback,
                        &cache,
                        settings.threads,
                        &job.cancel,
                    )
                }) {
                    Ok(stems) => {
                        separation_info = stems.metadata.clone();
                        separated = Some(stems);
                    }
                    Err(error) => {
                        check()?;
                        warnings.push(format!("No se pudo usar la separación local; se analizó la mezcla original: {error:#}"));
                        separation_info["fallback_reason"] = error.to_string().into();
                    }
                }
            }
            emit(
                "preparing",
                0.24,
                "Preparando la señal para el análisis musical",
            );
            media::convert(
                Path::new(&settings.ffmpeg_path),
                separated
                    .as_ref()
                    .map(|s| s.harmonic.as_path())
                    .unwrap_or(&source),
                &harmony,
                22050,
                1,
                work.path(),
                &job.cancel,
            )?;
            emit(
                "analyzing",
                0.35,
                "Escuchando la armonía · análisis en tu equipo",
            );
            let mut detected = match chords::analyze_wav(&harmony, &job.cancel, &|f| {
                emit(
                    "analyzing",
                    0.35 + f * 0.30,
                    "Detectando acordes mayores y menores",
                )
            }) {
                Ok(chords) => chords,
                Err(e) => {
                    check()?;
                    warnings.push(format!("No se pudieron detectar los acordes: {e:#}"));
                    vec![]
                }
            };
            for chord in &mut detected {
                chord.end_ms = chord.end_ms.min(duration_ms);
            }
            detected.retain(|c| c.start_ms < c.end_ms);
            check()?;
            let mut transcription = vec![];
            if with_lyrics {
                emit(
                    "transcribing",
                    0.72,
                    "Transcribiendo la letra con Whisper local · CPU",
                );
                let speech = work.path().join("speech.wav");
                let transcribed = (|| {
                    lyrics::validate_model(Path::new(&settings.model_path))?;
                    media::convert(
                        Path::new(&settings.ffmpeg_path),
                        separated
                            .as_ref()
                            .map(|s| s.vocals.as_path())
                            .unwrap_or(&source),
                        &speech,
                        16000,
                        1,
                        work.path(),
                        &job.cancel,
                    )?;
                    lyrics::transcribe(
                        Path::new(&settings.whisper_path),
                        Path::new(&settings.model_path),
                        &speech,
                        work.path(),
                        duration_ms,
                        &settings.language,
                        settings.threads,
                        &job.cancel,
                    )
                })();
                match transcribed {
                    Ok(text) => transcription = text,
                    Err(e) => {
                        check()?;
                        warnings.push(format!(
                            "Los acordes están disponibles; la letra no pudo transcribirse: {e:#}"
                        ));
                    }
                }
                if transcription.is_empty() && warnings.is_empty() {
                    warnings.push("No se detectó letra. Puede ser un pasaje instrumental o una transcripción sin resultado.".into());
                }
            }
            check()?;
            emit(
                "saving",
                0.94,
                "Guardando el resultado en la biblioteca local",
            );
            let waveform = waveform(&playback, &job.cancel)?;
            let hash = std::fs::read_to_string(dir.join("source.sha256")).unwrap_or_default();
            if let Some(practice) = song.analysis.pointer("/separation/practice") {
                if let Some(prepared_hash) = practice
                    .get("source_sha256")
                    .and_then(serde_json::Value::as_str)
                {
                    let playback_hash = match separation_info
                        .get("source_sha256")
                        .and_then(serde_json::Value::as_str)
                    {
                        Some(hash) => hash.to_owned(),
                        None => separation::file_hash_with_cancel(&playback, &job.cancel)?,
                    };
                    if prepared_hash == playback_hash {
                        separation_info["practice"] = if separation_info
                            .get("cache_key")
                            .is_some_and(|key| key == &practice["cache_key"])
                        {
                            // Rebuilding a damaged cache can change its report for the same WAV.
                            practice_stem_metadata(
                                separation_info.clone(),
                                practice
                                    .get("preparation_id")
                                    .and_then(serde_json::Value::as_str),
                            )
                        } else {
                            practice.clone()
                        };
                    }
                }
            }
            check()?;
            std::fs::rename(&playback, dir.join("playback.wav"))?;
            self.store.save_analysis(&song.id,AnalysisResult{duration_ms,lyrics:transcription,chords:detected,warnings,analysis:serde_json::json!({"run_id":job_id,"chord_engine":chords::ENGINE,"transcriber":"whisper.cpp-cpu","model":Path::new(&settings.model_path).file_name().unwrap_or_default().to_string_lossy(),"language":settings.language,"with_lyrics":with_lyrics,"source_sha256":hash,"youtube":youtube,"waveform":waveform,"separation":separation_info,"experimental":true})})
        })();
        match &result {
            Ok(song) => emit(
                if song.warnings.is_empty() {
                    "completed"
                } else {
                    "completed_with_warnings"
                },
                1.0,
                "Análisis guardado",
            ),
            Err(e) => emit(job.failure_stage(), 0.0, &format!("{e:#}")),
        }
        result
    }

    pub fn cancel(&self, job_id: &str) -> Result<()> {
        let active = self
            .active
            .lock()
            .map_err(|_| anyhow::anyhow!("No se pudo cancelar el trabajo."))?;
        let job = active
            .as_ref()
            .filter(|j| j.progress.job_id == job_id)
            .context("El trabajo ya terminó.")?;
        job.cancel.store(true, Ordering::Relaxed);
        Ok(())
    }

    pub fn delete_song(&self, id: &str, expected_revision: u64) -> Result<Option<String>> {
        let active = self
            .active
            .lock()
            .map_err(|_| anyhow::anyhow!("No se pudo comprobar el análisis activo."))?;
        anyhow::ensure!(
            !active
                .as_ref()
                .is_some_and(|job| job.progress.song_id == id),
            "Espera a que termine el análisis de esta canción o cancélalo antes de eliminarla."
        );
        self.store.delete_song(id, expected_revision)
    }
    pub fn cancel_all(&self) {
        if let Ok(active) = self.active.lock() {
            if let Some(job) = active.as_ref() {
                job.cancel.store(true, Ordering::Relaxed);
            }
        }
    }
    pub fn current_job(&self) -> Result<Option<Progress>> {
        Ok(self
            .active
            .lock()
            .map_err(|_| anyhow::anyhow!("No se pudo consultar el trabajo."))?
            .as_ref()
            .map(|j| j.progress.clone()))
    }

    pub fn import_file(&self, source: &Path) -> Result<SongDocument> {
        let meta = std::fs::metadata(source).context("El archivo seleccionado no existe.")?;
        anyhow::ensure!(
            meta.is_file() && meta.len() > 0 && meta.len() <= MAX_SOURCE_BYTES,
            "El archivo está vacío o supera 2 GiB."
        );
        let title = source
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        let staged = tempfile::Builder::new()
            .prefix(".import-")
            .tempdir_in(&self.store.root)?;
        let hash = media::copy_with_hash(
            source,
            &staged.path().join("source"),
            MAX_SOURCE_BYTES,
            &AtomicBool::new(false),
        )?;
        std::fs::write(staged.path().join("source.sha256"), hash)?;
        self.store.create_prepared_song(
            &title,
            &source.file_name().unwrap_or_default().to_string_lossy(),
            staged.path(),
        )
    }

    pub fn import_youtube(&self, url: &str) -> Result<SongDocument> {
        anyhow::ensure!(
            !self.store.settings()?.offline,
            "Desactiva el modo sin conexión para importar de YouTube."
        );
        let url = media::validate_youtube_url(url)?;
        self.store.create_song(
            &format!("YouTube · {}", url.split("v=").last().unwrap_or("video")),
            &url,
        )
    }

    pub fn import_model(&self, path: &Path) -> Result<Settings> {
        lyrics::validate_model(path)?;
        let staged = tempfile::Builder::new()
            .prefix(".model-import-")
            .tempdir_in(self.store.root.join("models"))?;
        let candidate = staged.path().join(
            path.file_name()
                .context("El modelo no tiene nombre de archivo.")?,
        );
        let hash = media::copy_with_hash(
            path,
            &candidate,
            4 * 1024 * 1024 * 1024,
            &AtomicBool::new(false),
        )?;
        lyrics::validate_model(&candidate)?;
        let known_name = path
            .file_name()
            .is_some_and(|n| n.to_string_lossy().eq_ignore_ascii_case("ggml-small.bin"));
        if known_name {
            anyhow::ensure!(
                hash == lyrics::SMALL_MODEL_SHA256,
                "El SHA-256 del modelo small no coincide. Se conservó el modelo instalado."
            );
        }
        if hash != lyrics::SMALL_MODEL_SHA256 {
            let settings = self.store.settings()?;
            anyhow::ensure!(
                Path::new(&settings.whisper_path).is_file(),
                "Configura Whisper local para verificar este modelo antes de importarlo."
            );
            let audio = staged.path().join("model-check.wav");
            let mut wav = hound::WavWriter::create(
                &audio,
                hound::WavSpec {
                    channels: 1,
                    sample_rate: 16000,
                    bits_per_sample: 16,
                    sample_format: hound::SampleFormat::Int,
                },
            )?;
            for _ in 0..16000 {
                wav.write_sample(0i16)?;
            }
            wav.finalize()?;
            lyrics::transcribe(
                Path::new(&settings.whisper_path),
                &candidate,
                &audio,
                staged.path(),
                1000,
                "auto",
                2,
                &AtomicBool::new(false),
            )
            .context("Whisper no pudo leer el modelo. Se conservó el modelo instalado.")?;
        }
        let destination = self.store.root.join("models").join(
            path.file_name()
                .context("El modelo no tiene nombre de archivo.")?,
        );
        std::fs::rename(candidate, &destination)?;
        let mut settings = self.store.settings()?;
        settings.model_path = destination.to_string_lossy().into_owned();
        self.store.save_settings(&settings)?;
        Ok(settings)
    }

    pub fn diagnostics(&self) -> Result<Diagnostics> {
        let settings = self.store.settings()?;
        let tools = [
            ("FFmpeg", &settings.ffmpeg_path),
            ("FFprobe", &settings.ffprobe_path),
            ("Whisper", &settings.whisper_path),
            ("yt-dlp", &settings.ytdlp_path),
            ("Deno", &settings.deno_path),
        ]
        .into_iter()
        .map(|(name, path)| ToolStatus {
            name: name.into(),
            path: path.clone(),
            available: Path::new(path).is_file(),
            detail: if Path::new(path).is_file() {
                "Disponible en disco"
            } else {
                "Selecciona el ejecutable local"
            }
            .into(),
        })
        .collect();
        let model_result = lyrics::validate_model(Path::new(&settings.model_path));
        let model = ToolStatus {
            name: "Modelo Whisper".into(),
            path: settings.model_path,
            available: model_result.is_ok(),
            detail: model_result
                .err()
                .map(|e| e.to_string())
                .unwrap_or_else(|| "GGML local · procesamiento por CPU".into()),
        };
        let separation_result = separation::validate_runtime(Path::new(&settings.separator_path));
        let separation = ToolStatus {
            name: "Separación de voz".into(),
            path: settings.separator_path,
            available: separation_result.is_ok(),
            detail: separation_result
                .err()
                .map(|e| e.to_string())
                .unwrap_or_else(|| "Modelo local listo · CPU".into()),
        };
        Ok(Diagnostics {
            tablature: {
                let runtime = tablature::validate_runtime(Path::new(&settings.tablature_path));
                ToolStatus {
                    name: "Tablaturas experimentales".into(),
                    path: settings.tablature_path.clone(),
                    available: runtime.is_ok(),
                    detail: runtime
                        .err()
                        .map(|e| e.to_string())
                        .unwrap_or_else(|| "Motor CPU local listo".into()),
                }
            },
            tools,
            model,
            separation,
            data_dir: self.store.root.to_string_lossy().into_owned(),
            recovery_notice: self.recovery_notice.clone(),
            transcription_thread_limit: transcription_thread_limit(),
        })
    }
}

struct JobRelease<'a> {
    service: &'a Service,
    id: String,
}

impl ActiveJob {
    fn check_cancelled(&self) -> Result<()> {
        anyhow::ensure!(!self.cancel.load(Ordering::Relaxed), "Trabajo cancelado.");
        Ok(())
    }

    fn failure_stage(&self) -> &'static str {
        if self.cancel.load(Ordering::Relaxed) {
            "cancelled"
        } else {
            "failed"
        }
    }
}

impl Drop for JobRelease<'_> {
    fn drop(&mut self) {
        if let Ok(mut active) = self.service.active.lock() {
            if active
                .as_ref()
                .is_some_and(|j| j.progress.job_id == self.id)
            {
                *active = None;
                let _ = std::fs::remove_file(self.service.store.root.join("pending-job.json"));
            }
        }
    }
}

fn practice_stem_metadata(
    mut metadata: serde_json::Value,
    preparation_id: Option<&str>,
) -> serde_json::Value {
    if let Some(object) = metadata.as_object_mut() {
        for key in ["enabled", "used", "lyric_input", "chord_input"] {
            object.remove(key);
        }
        if let Some(id) = preparation_id {
            object.insert("preparation_id".into(), id.into());
        }
    }
    metadata
}

fn find_tool(runtime: &Path, name: &str) -> Option<PathBuf> {
    let file = format!("{name}{}", if cfg!(windows) { ".exe" } else { "" });
    for path in [
        runtime.join(&file),
        runtime.join("whisper/Release").join(&file),
        runtime.join("whisper/bin").join(&file),
        runtime.join("whisper").join(&file),
    ] {
        if path.is_file() {
            return Some(path);
        }
    }
    std::env::var_os("PATH").and_then(|path| {
        std::env::split_paths(&path)
            .map(|p| p.join(&file))
            .find(|p| p.is_file())
    })
}

fn recover_interrupted(store: &Store, pending: &Path) -> Option<String> {
    let result = (|| -> Result<bool> {
        let mut recovered = false;
        for (root, prefix) in [
            (&store.root, ".import-"),
            (&store.root.join("models"), ".model-import-"),
            (&store.root.join("cache/separation"), ".separation-"),
        ] {
            if !root.exists() {
                continue;
            }
            anyhow::ensure!(
                root.canonicalize()?.starts_with(store.root.canonicalize()?)
                    && !std::fs::symlink_metadata(root)?.file_type().is_symlink(),
                "El directorio de recuperación está fuera de la biblioteca."
            );
            for entry in std::fs::read_dir(root)? {
                let entry = entry?;
                if entry.file_name().to_string_lossy().starts_with(prefix)
                    && entry.file_type()?.is_dir()
                {
                    remove_owned_directory(root, &entry.path())?;
                    recovered = true;
                }
            }
        }
        if pending.is_file() {
            let job: Progress = serde_json::from_slice(&std::fs::read(pending)?)?;
            let dir = store.song_dir(&job.song_id)?.canonicalize()?;
            anyhow::ensure!(
                dir.parent() == Some(store.root.join("songs").canonicalize()?.as_path()),
                "El directorio de recuperación está fuera de la biblioteca."
            );
            for entry in std::fs::read_dir(&dir)? {
                let entry = entry?;
                if entry.file_name().to_string_lossy().starts_with(".work-")
                    && entry.file_type()?.is_dir()
                {
                    remove_owned_directory(&dir, &entry.path())?;
                }
            }
            std::fs::remove_file(pending)?;
            recovered = true;
        }
        Ok(recovered)
    })();
    match result{Ok(true)=>Some("Se recuperó un trabajo interrumpido y se limpiaron sus temporales. Puedes volver a analizar la canción; sus revisiones y original se conservaron.".into()),Ok(false)=>None,Err(e)=>Some(format!("El análisis anterior se interrumpió. No se pudo completar la limpieza de temporales: {e:#}"))}
}

fn remove_owned_directory(root: &Path, target: &Path) -> Result<()> {
    anyhow::ensure!(
        !std::fs::symlink_metadata(target)?.file_type().is_symlink(),
        "No se elimina un enlace durante la recuperación."
    );
    let root = root.canonicalize()?;
    let target = target.canonicalize()?;
    anyhow::ensure!(
        target.parent() == Some(root.as_path()),
        "El temporal está fuera del directorio esperado."
    );
    std::fs::remove_dir_all(target)?;
    Ok(())
}

fn waveform(path: &Path, cancel: &AtomicBool) -> Result<Vec<f32>> {
    anyhow::ensure!(!cancel.load(Ordering::Relaxed), "Trabajo cancelado.");
    let mut wav = hound::WavReader::open(path)?;
    let total = wav.len() as usize;
    let mut out = vec![0.0f32; 320];
    for (i, sample) in wav.samples::<i16>().enumerate() {
        if i % 4096 == 0 {
            anyhow::ensure!(!cancel.load(Ordering::Relaxed), "Trabajo cancelado.");
        }
        let value = (sample? as f32 / 32768.0).abs();
        let index = (i * 320 / total.max(1)).min(319);
        out[index] = out[index].max(value);
    }
    let peak = out.iter().copied().fold(0.0, f32::max).max(0.001);
    for value in &mut out {
        *value = (*value / peak).sqrt();
    }
    Ok(out)
}

#[cfg(test)]
mod waveform_tests {
    #[test]
    fn mono_and_stereo_waveforms_follow_the_same_playback_timeline() {
        let dir = tempfile::tempdir().unwrap();
        let mut results = Vec::new();
        for channels in [1, 2] {
            let path = dir.path().join(format!("{channels}.wav"));
            let mut wav = hound::WavWriter::create(
                &path,
                hound::WavSpec {
                    channels,
                    sample_rate: 44100,
                    bits_per_sample: 16,
                    sample_format: hound::SampleFormat::Int,
                },
            )
            .unwrap();
            for frame in 0..640 {
                for _ in 0..channels {
                    wav.write_sample(if frame == 80 || frame == 400 {
                        12000i16
                    } else {
                        0
                    })
                    .unwrap();
                }
            }
            wav.finalize().unwrap();
            results
                .push(super::waveform(&path, &std::sync::atomic::AtomicBool::new(false)).unwrap());
        }
        assert_eq!(results[0], results[1]);
        assert_eq!(results[1][40], 1.0);
        assert_eq!(results[1][200], 1.0);
    }
}
