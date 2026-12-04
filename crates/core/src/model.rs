use serde::{Deserialize, Serialize};

pub const MAX_DURATION_MS: u64 = 60 * 60 * 1000;
pub const MAX_SOURCE_BYTES: u64 = 2 * 1024 * 1024 * 1024;

pub const fn transcription_thread_limit() -> Option<usize> {
    if cfg!(all(target_os = "macos", target_arch = "x86_64")) {
        Some(2)
    } else {
        None
    }
}

pub fn effective_transcription_threads(requested: usize) -> usize {
    bound_transcription_threads(requested, transcription_thread_limit())
}

fn bound_transcription_threads(requested: usize, limit: Option<usize>) -> usize {
    requested.clamp(1, limit.unwrap_or(64))
}

#[cfg(test)]
mod transcription_thread_tests {
    use super::*;

    #[test]
    fn mac_intel_limit_caps_legacy_requests_and_keeps_a_single_thread() {
        assert_eq!(bound_transcription_threads(8, Some(2)), 2);
        assert_eq!(bound_transcription_threads(32, Some(2)), 2);
        assert_eq!(bound_transcription_threads(1, Some(2)), 1);
        assert_eq!(bound_transcription_threads(0, Some(2)), 1);
    }

    #[test]
    fn other_platforms_keep_their_requested_threads_up_to_the_existing_ceiling() {
        assert_eq!(bound_transcription_threads(8, None), 8);
        assert_eq!(bound_transcription_threads(32, None), 32);
        assert_eq!(bound_transcription_threads(64, None), 64);
        assert_eq!(bound_transcription_threads(80, None), 64);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub offline: bool,
    pub auto_download_updates: bool,
    pub language: String,
    pub model_path: String,
    pub ffmpeg_path: String,
    pub ffprobe_path: String,
    pub whisper_path: String,
    pub ytdlp_path: String,
    pub deno_path: String,
    pub separate_sources: bool,
    pub separator_path: String,
    pub tablature_path: String,
    pub threads: usize,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            offline: true,
            auto_download_updates: true,
            language: "es".into(),
            model_path: String::new(),
            ffmpeg_path: String::new(),
            ffprobe_path: String::new(),
            whisper_path: String::new(),
            ytdlp_path: String::new(),
            deno_path: String::new(),
            separate_sources: false,
            separator_path: String::new(),
            tablature_path: String::new(),
            threads: effective_transcription_threads(8),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct LyricSegment {
    pub start_ms: u64,
    pub end_ms: u64,
    pub text: String,
    #[serde(default)]
    pub words: Vec<LyricWord>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct LyricWord {
    pub text: String,
    pub start_ms: u64,
    pub end_ms: u64,
    pub start_char: usize,
    pub end_char: usize,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct LyricAnchor {
    pub lyric_index: usize,
    pub char_index: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ChordSegment {
    pub start_ms: u64,
    pub end_ms: u64,
    pub root: Option<u8>,
    pub quality: Option<String>,
    pub label: String,
    pub score: f32,
    pub evidence_kind: String,
    pub engine_version: String,
    #[serde(default)]
    pub lyric_anchor: Option<LyricAnchor>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Edits {
    pub lyrics: Option<Vec<LyricSegment>>,
    pub chords: Option<Vec<ChordSegment>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SongDocument {
    pub schema_version: u32,
    pub id: String,
    pub title: String,
    pub source: String,
    pub created_at: u64,
    pub revision: u64,
    pub duration_ms: u64,
    pub status: String,
    pub audio_path: Option<String>,
    pub lyrics: Vec<LyricSegment>,
    pub chords: Vec<ChordSegment>,
    pub edits: Edits,
    pub warnings: Vec<String>,
    pub analysis: serde_json::Value,
    #[serde(default)]
    pub practice: PracticeSettings,
    #[serde(default)]
    pub practice_revision: u64,
    #[serde(default)]
    pub tablature: Option<crate::tablature::TabDocument>,
    #[serde(default)]
    pub tablature_revision: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SongMarker {
    pub id: String,
    pub start_ms: u64,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct PracticeSettings {
    pub transpose: i8,
    pub capo: u8,
    pub prefer_flats: bool,
    pub bpm: Option<f64>,
    pub beats_per_bar: u8,
    pub beat_unit: u8,
    pub beat_offset_ms: u64,
    pub show_grid: bool,
    pub metronome_enabled: bool,
    pub loop_start_ms: Option<u64>,
    pub loop_end_ms: Option<u64>,
    pub loop_enabled: bool,
    pub markers: Vec<SongMarker>,
}
impl Default for PracticeSettings {
    fn default() -> Self {
        Self {
            transpose: 0,
            capo: 0,
            prefer_flats: false,
            bpm: None,
            beats_per_bar: 4,
            beat_unit: 4,
            beat_offset_ms: 0,
            show_grid: true,
            metronome_enabled: false,
            loop_start_ms: None,
            loop_end_ms: None,
            loop_enabled: false,
            markers: vec![],
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AnalysisResult {
    pub duration_ms: u64,
    pub lyrics: Vec<LyricSegment>,
    pub chords: Vec<ChordSegment>,
    pub warnings: Vec<String>,
    pub analysis: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Progress {
    pub job_id: String,
    pub song_id: String,
    pub stage: String,
    pub fraction: f32,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolStatus {
    pub name: String,
    pub path: String,
    pub available: bool,
    pub detail: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Diagnostics {
    pub tools: Vec<ToolStatus>,
    pub model: ToolStatus,
    pub separation: ToolStatus,
    pub tablature: ToolStatus,
    pub data_dir: String,
    pub recovery_notice: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transcription_thread_limit: Option<usize>,
}

impl SongDocument {
    pub fn effective_lyrics(&self) -> &[LyricSegment] {
        self.edits.lyrics.as_deref().unwrap_or(&self.lyrics)
    }
    pub fn effective_chords(&self) -> &[ChordSegment] {
        self.edits.chords.as_deref().unwrap_or(&self.chords)
    }
}

pub fn validate_segments(
    duration_ms: u64,
    lyrics: &[LyricSegment],
    chords: &[ChordSegment],
) -> anyhow::Result<()> {
    anyhow::ensure!(
        duration_ms > 0 && duration_ms <= MAX_DURATION_MS,
        "La duración no es válida."
    );
    let mut end = 0;
    for s in lyrics {
        let chars: Vec<char> = s.text.chars().collect();
        for w in &s.words {
            anyhow::ensure!(
                w.start_ms >= s.start_ms
                    && w.start_ms < w.end_ms
                    && w.end_ms <= s.end_ms
                    && w.start_char < w.end_char
                    && w.end_char <= chars.len(),
                "Los tiempos o la posición de una palabra no son válidos."
            );
        }
        anyhow::ensure!(
            s.start_ms >= end && s.start_ms < s.end_ms && s.end_ms <= duration_ms,
            "Los tiempos de la letra se superponen o están fuera de la canción."
        );
        anyhow::ensure!(
            s.text.len() <= 16384,
            "El segmento de letra es demasiado largo."
        );
        end = s.end_ms;
    }
    end = 0;
    for s in chords {
        if let Some(anchor) = &s.lyric_anchor {
            let line = lyrics.get(anchor.lyric_index).ok_or_else(|| {
                anyhow::anyhow!("La posición del acorde no corresponde a una frase de la letra.")
            })?;
            anyhow::ensure!(
                line.text
                    .chars()
                    .nth(anchor.char_index)
                    .is_some_and(|c| !c.is_whitespace()),
                "La posición del acorde debe señalar una palabra de la letra."
            );
        }
        anyhow::ensure!(
            s.start_ms >= end && s.start_ms < s.end_ms && s.end_ms <= duration_ms,
            "Los tiempos de los acordes se superponen o están fuera de la canción."
        );
        anyhow::ensure!(
            !s.label.trim().is_empty() && s.label.len() <= 64,
            "El nombre del acorde no es válido."
        );
        anyhow::ensure!(
            s.score.is_finite() && (0.0..=1.0).contains(&s.score),
            "La puntuación musical no es válida."
        );
        anyhow::ensure!(
            s.root.is_none_or(|r| r < 12),
            "La raíz musical no es válida."
        );
        end = s.end_ms;
    }
    Ok(())
}
