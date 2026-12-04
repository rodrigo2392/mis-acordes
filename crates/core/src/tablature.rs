use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    io::Write,
    path::{Component, Path, PathBuf},
    sync::atomic::AtomicBool,
};

pub const MAX_TAB_DURATION: u64 = 600_000;
const TUNING: [u8; 6] = [64, 59, 55, 50, 45, 40];

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct TabNote {
    pub id: String,
    pub start_ms: u64,
    pub end_ms: u64,
    pub midi: u8,
    pub string: Option<u8>,
    pub fret: Option<u8>,
    pub amplitude: f32,
    #[serde(default)]
    pub pitch_bend_bins: Vec<i16>,
    #[serde(default)]
    pub pitch_bend_step_ms: Option<f64>,
    #[serde(default)]
    pub manually_edited: bool,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct TabRegion {
    pub id: String,
    pub start_ms: u64,
    pub end_ms: u64,
    #[serde(default)]
    pub score: f32,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Default)]
pub struct TabContent {
    pub regions: Vec<TabRegion>,
    pub notes: Vec<TabNote>,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct TabDocument {
    pub original: TabContent,
    pub edits: Option<TabContent>,
    pub source_sha256: String,
    pub guitar_file: Option<String>,
    pub guitar_sha256: Option<String>,
    pub metadata: serde_json::Value,
}
impl TabDocument {
    pub fn effective(&self) -> &TabContent {
        self.edits.as_ref().unwrap_or(&self.original)
    }
}
fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 80
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}
pub fn validate(content: &TabContent, duration: u64) -> Result<()> {
    anyhow::ensure!(
        duration > 0 && duration <= MAX_TAB_DURATION,
        "Las tablaturas experimentales admiten canciones de hasta diez minutos."
    );
    anyhow::ensure!(
        content.notes.len() <= 20000 && content.regions.len() <= 256,
        "La tablatura tiene demasiados elementos."
    );
    let mut ids = HashSet::new();
    let mut end = 0;
    for r in &content.regions {
        anyhow::ensure!(
            valid_id(&r.id)
                && ids.insert(&r.id)
                && r.start_ms >= end
                && r.start_ms < r.end_ms
                && r.end_ms <= duration
                && r.score.is_finite()
                && (0.0..=1.0).contains(&r.score),
            "Los tramos de tablatura no son válidos o se superponen."
        );
        end = r.end_ms;
    }
    let mut start = 0;
    let mut strings = [0; 6];
    for n in &content.notes {
        anyhow::ensure!(
            valid_id(&n.id)
                && ids.insert(&n.id)
                && n.start_ms >= start
                && n.start_ms < n.end_ms
                && n.end_ms <= duration
                && (40..=86).contains(&n.midi)
                && n.amplitude.is_finite()
                && (0.0..=1.0).contains(&n.amplitude),
            "La nota tiene una altura o tiempos inválidos, o un identificador repetido."
        );
        anyhow::ensure!(
            content
                .regions
                .iter()
                .any(|r| r.start_ms <= n.start_ms && n.end_ms <= r.end_ms),
            "Hay notas fuera de los tramos de tablatura."
        );
        match (n.string, n.fret) {
            (Some(s @ 1..=6), Some(f @ 0..=22)) => {
                anyhow::ensure!(TUNING[s as usize - 1] + f == n.midi && n.start_ms >= strings[s as usize - 1], "La cuerda y el traste no corresponden a la nota o se superponen en la misma cuerda.");
                strings[s as usize - 1] = n.end_ms;
            }
            (None, None) => (),
            _ => anyhow::bail!("La cuerda o el traste no son válidos."),
        }
        anyhow::ensure!(
            n.pitch_bend_bins.len() <= 60000
                && n.pitch_bend_bins.iter().all(|b| (-64..=64).contains(b))
                && n.pitch_bend_step_ms
                    .is_none_or(|s| s.is_finite() && s > 0.0 && s <= MAX_TAB_DURATION as f64),
            "La curva de afinación no es válida."
        );
        start = n.start_ms;
    }
    Ok(())
}

pub fn export_text(content: &TabContent, title: &str) -> String {
    let mut out =
        format!("{title}\nTablatura experimental · E A D G B e · tiempos en segundos\n\n");
    for group in content.notes.chunks(12) {
        out.push_str("t ");
        for note in group {
            out.push_str(&format!(
                "{:^9}",
                format!("{:.2}", note.start_ms as f64 / 1000.0)
            ));
        }
        out.push('\n');
        for (i, name) in ["e", "B", "G", "D", "A", "E"].iter().enumerate() {
            out.push_str(&format!("{name}|"));
            for note in group {
                let fret = if note.string == Some(i as u8 + 1) {
                    note.fret.map(|f| f.to_string()).unwrap_or_default()
                } else {
                    String::new()
                };
                out.push_str(&format!("{fret:-^9}"));
            }
            out.push_str("|\n");
        }
        out.push('\n');
    }
    out
}
pub fn export_midi(content: &TabContent) -> Vec<u8> {
    // SMF format 0, 1000 ticks/s: 500 ticks/quarter at 120 BPM. No time quantization.
    fn variable(mut value: u64) -> Vec<u8> {
        let mut b = vec![(value & 127) as u8];
        value >>= 7;
        while value > 0 {
            b.push((value as u8 & 127) | 128);
            value >>= 7;
        }
        b.reverse();
        b
    }
    let mut events = Vec::new();
    for n in &content.notes {
        let channel = n.string.unwrap_or(1) - 1;
        events.push((
            n.start_ms,
            1u8,
            vec![
                0x90 | channel,
                n.midi,
                (n.amplitude * 127.0).round().clamp(1.0, 127.0) as u8,
            ],
        ));
        events.push((n.end_ms, 0u8, vec![0x80 | channel, n.midi, 0]));
    }
    events.sort_by_key(|e| (e.0, e.1));
    let mut track = vec![0, 0xff, 0x51, 3, 7, 0xa1, 0x20];
    for c in 0..6 {
        track.extend([0, 0xc0 | c, 27]);
    }
    let mut last = 0;
    for (time, _, bytes) in events {
        track.extend(variable(time - last));
        track.extend(bytes);
        last = time;
    }
    track.extend([0, 0xff, 0x2f, 0]);
    let mut out = b"MThd\0\0\0\x06\0\0\0\x01\x01\xf4MTrk".to_vec();
    out.extend((track.len() as u32).to_be_bytes());
    out.extend(track);
    out
}

pub fn export_document(
    song: &crate::model::SongDocument,
    format: &str,
    destination: &Path,
) -> Result<()> {
    let doc = song
        .tablature
        .as_ref()
        .context("La canción todavía no tiene tablatura.")?;
    validate(doc.effective(), song.duration_ms)?;
    let bytes = match format {
        "txt" => export_text(doc.effective(), &song.title).into_bytes(),
        "mid" => export_midi(doc.effective()),
        "json" => serde_json::to_vec_pretty(doc)?,
        _ => anyhow::bail!("Formato de tablatura no admitido."),
    };
    let mut file =
        tempfile::NamedTempFile::new_in(destination.parent().context("El destino no es válido.")?)?;
    file.write_all(&bytes)?;
    file.as_file().sync_all()?;
    file.persist(destination).map_err(|e| e.error)?;
    Ok(())
}

#[derive(Deserialize)]
struct RuntimeAsset {
    path: String,
    sha256: String,
}
#[derive(Deserialize)]
struct RuntimeManifest {
    engine: String,
    python: String,
    worker: String,
    assets: Vec<RuntimeAsset>,
}
pub struct TabRuntime {
    pub python: PathBuf,
    pub worker: PathBuf,
    root: PathBuf,
    manifest: RuntimeManifest,
}
fn internal_file(root: &Path, relative: &str) -> Result<PathBuf> {
    let p = Path::new(relative);
    anyhow::ensure!(
        !relative.is_empty() && p.components().all(|c| matches!(c, Component::Normal(_))),
        "El motor contiene una ruta externa o inválida."
    );
    let expected = root.join(p);
    let actual = expected
        .canonicalize()
        .context("Falta un archivo del motor local de tablaturas.")?;
    anyhow::ensure!(
        actual == expected && actual.is_file(),
        "El motor local contiene un enlace externo."
    );
    Ok(actual)
}
pub fn validate_runtime(root: &Path) -> Result<TabRuntime> {
    let root = root
        .canonicalize()
        .context("Elige la carpeta del motor local de tablaturas en Ajustes.")?;
    let manifest = internal_file(&root, "manifest.json")?;
    anyhow::ensure!(
        manifest.metadata()?.len() <= 1024 * 1024,
        "El manifiesto del motor no es válido."
    );
    let manifest: RuntimeManifest = serde_json::from_slice(&std::fs::read(manifest)?)?;
    anyhow::ensure!(
        manifest.engine == "tablature-cpu-v1"
            && manifest.worker == "worker.py"
            && manifest.assets.len() <= 32,
        "Este motor de tablaturas no es compatible."
    );
    for required in [
        "worker.py",
        "engine/prototype.py",
        "engine/core.py",
        "models/solo.safetensors",
        "models/guitar.safetensors",
        "models/mert-config.json",
        "models/basic-pitch.onnx",
    ] {
        anyhow::ensure!(
            manifest
                .assets
                .iter()
                .filter(|a| a.path == required)
                .count()
                == 1,
            "El manifiesto del motor está incompleto."
        );
    }
    for a in &manifest.assets {
        internal_file(&root, &a.path)?;
        anyhow::ensure!(
            a.sha256.len() == 64 && a.sha256.bytes().all(|b| b.is_ascii_hexdigit()),
            "El manifiesto contiene un hash inválido."
        );
    }
    let python = internal_file(&root, &manifest.python)?;
    let worker = internal_file(&root, &manifest.worker)?;
    Ok(TabRuntime {
        root,
        python,
        worker,
        manifest,
    })
}
pub struct PreparedTab {
    pub directory: tempfile::TempDir,
    pub document: TabDocument,
}
pub fn prepare(
    runtime: &Path,
    input: &Path,
    song_dir: &Path,
    range: Option<(u64, u64)>,
    duration: u64,
    threads: usize,
    cancel: &AtomicBool,
) -> Result<PreparedTab> {
    anyhow::ensure!(
        duration > 0 && duration <= MAX_TAB_DURATION,
        "Las tablaturas experimentales admiten canciones de hasta diez minutos."
    );
    if let Some((a, b)) = range {
        anyhow::ensure!(a < b && b <= duration, "El tramo A–B no es válido.");
    }
    let runtime = validate_runtime(runtime)?;
    for asset in &runtime.manifest.assets {
        let file = internal_file(&runtime.root, &asset.path)?;
        anyhow::ensure!(
            crate::separation::file_hash_with_cancel(&file, cancel)? == asset.sha256,
            "Se modificó un archivo del motor local: {}. Vuelve a prepararlo.",
            asset.path
        );
    }
    let source_sha256 = crate::separation::file_hash_with_cancel(input, cancel)?;
    let directory = tempfile::Builder::new()
        .prefix(".work-tablature-")
        .tempdir_in(song_dir)?;
    let mut args = vec![
        runtime.worker.to_string_lossy().into_owned(),
        "--input".into(),
        input.to_string_lossy().into_owned(),
        "--output".into(),
        directory.path().to_string_lossy().into_owned(),
        "--threads".into(),
        threads.clamp(1, 16).to_string(),
        "--duration-ms".into(),
        duration.to_string(),
    ];
    if let Some((a, b)) = range {
        args.extend([
            "--start".into(),
            a.to_string(),
            "--end".into(),
            b.to_string(),
        ]);
    }
    crate::process::run_tool(&runtime.python, &args, directory.path(), cancel)?;
    let report = internal_file(directory.path(), "result.json")?;
    anyhow::ensure!(
        report.metadata()?.len() <= 32 * 1024 * 1024,
        "El resultado de tablatura es demasiado grande."
    );
    #[derive(Deserialize)]
    struct Report {
        original: TabContent,
        source_sha256: String,
        metadata: serde_json::Value,
    }
    let report: Report = serde_json::from_slice(&std::fs::read(report)?)?;
    anyhow::ensure!(
        report.source_sha256 == source_sha256
            && report.metadata["offline"] == true
            && report.metadata["duration_ms"]
                .as_u64()
                .is_some_and(|d| d.abs_diff(duration) <= 2),
        "La tablatura no corresponde al audio local."
    );
    anyhow::ensure!(
        crate::separation::file_hash_with_cancel(input, cancel)? == source_sha256,
        "El audio cambió durante el análisis de tablatura."
    );
    validate(&report.original, duration)?;
    let guitar_sha256 = if !report.original.regions.is_empty() {
        let path = internal_file(directory.path(), "guitar.wav")?;
        let wav = hound::WavReader::open(&path)?;
        let spec = wav.spec();
        anyhow::ensure!(
            spec.channels == 2
                && spec.sample_rate == 44100
                && (wav.duration() as u64 * 1000 / 44100).abs_diff(duration) <= 2,
            "La pista de guitarra no está alineada con la canción."
        );
        Some(crate::separation::file_hash_with_cancel(&path, cancel)?)
    } else {
        None
    };
    Ok(PreparedTab {
        directory,
        document: TabDocument {
            original: report.original,
            edits: None,
            source_sha256,
            guitar_file: None,
            guitar_sha256,
            metadata: report.metadata,
        },
    })
}

pub fn guitar_path(song_dir: &Path, doc: &TabDocument) -> Result<PathBuf> {
    let relative = doc
        .guitar_file
        .as_ref()
        .context("No hay una pista de guitarra preparada.")?;
    let parts = Path::new(relative).components().collect::<Vec<_>>();
    anyhow::ensure!(
        parts.len() == 2 && parts[1].as_os_str() == "guitar.wav",
        "La ruta de guitarra no es válida."
    );
    let folder = parts[0]
        .as_os_str()
        .to_str()
        .context("La ruta no es válida.")?;
    uuid::Uuid::parse_str(
        folder
            .strip_prefix("tablature-")
            .context("La ruta de guitarra no pertenece a la canción.")?,
    )?;
    let root = song_dir.canonicalize()?;
    let path = internal_file(&root, relative)?;
    anyhow::ensure!(
        crate::separation::file_hash(&path)? == doc.guitar_sha256.as_deref().unwrap_or(""),
        "La pista de guitarra cambió. Vuelve a generarla."
    );
    Ok(path)
}
