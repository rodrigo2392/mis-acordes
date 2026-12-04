export interface LyricSegment {
  words?: LyricWord[];
  start_ms: number;
  end_ms: number;
  text: string;
}
export interface LyricWord {
  text: string;
  start_ms: number;
  end_ms: number;
  start_char: number;
  end_char: number;
}
export interface LyricAnchor {
  lyric_index: number;
  char_index: number;
}
export interface ChordSegment {
  lyric_anchor?: LyricAnchor | null;
  start_ms: number;
  end_ms: number;
  root: number | null;
  quality: string | null;
  label: string;
  score: number;
  evidence_kind: string;
  engine_version: string;
}
export interface Edits {
  lyrics: LyricSegment[] | null;
  chords: ChordSegment[] | null;
}
export interface SongDocument {
  tablature?: TabDocument | null;
  tablature_revision?: number;
  schema_version: number;
  id: string;
  title: string;
  source: string;
  created_at: number;
  revision: number;
  duration_ms: number;
  status: string;
  audio_path: string | null;
  lyrics: LyricSegment[];
  chords: ChordSegment[];
  edits: Edits;
  warnings: string[];
  analysis: Record<string, unknown>;
  practice?: PracticeSettings;
  practice_revision?: number;
}
export interface SongMarker {
  id: string;
  start_ms: number;
  title: string;
}
export interface PracticeSettings {
  transpose: number;
  capo: number;
  prefer_flats: boolean;
  bpm: number | null;
  beats_per_bar: number;
  beat_unit: number;
  beat_offset_ms: number;
  show_grid: boolean;
  metronome_enabled: boolean;
  loop_start_ms: number | null;
  loop_end_ms: number | null;
  loop_enabled: boolean;
  markers: SongMarker[];
}
export interface TempoEstimate {
  bpm: number | null;
  confidence: number;
  beat_offset_ms: number;
}
export type StemName = "vocals" | "bass" | "drums" | "other";
export interface StemTrack {
  name: StemName;
  src: string;
}
export interface Settings {
  tablature_path: string;
  offline: boolean;
  auto_download_updates: boolean;
  language: string;
  model_path: string;
  ffmpeg_path: string;
  ffprobe_path: string;
  whisper_path: string;
  ytdlp_path: string;
  deno_path: string;
  separate_sources: boolean;
  separator_path: string;
  threads: number;
}
export interface ToolStatus {
  name: string;
  path: string;
  available: boolean;
  detail: string;
}
export interface Diagnostics {
  tablature?: ToolStatus;
  transcription_thread_limit?: number | null;
  tools: ToolStatus[];
  model: ToolStatus;
  separation: ToolStatus;
  data_dir: string;
  recovery_notice: string | null;
}
export interface Progress {
  job_id: string;
  song_id: string;
  stage: string;
  fraction: number;
  message: string;
}
export interface Bootstrap {
  songs: SongDocument[];
  settings: Settings;
  diagnostics: Diagnostics;
  current_job: Progress | null;
}

export interface TabNote {
  id: string;
  start_ms: number;
  end_ms: number;
  midi: number;
  string: number | null;
  fret: number | null;
  amplitude: number;
  pitch_bend_bins?: number[];
  pitch_bend_step_ms?: number | null;
  manually_edited?: boolean;
}
export interface TabRegion {
  id: string;
  start_ms: number;
  end_ms: number;
  score: number;
}
export interface TabContent {
  regions: TabRegion[];
  notes: TabNote[];
}
export interface TabDocument {
  original: TabContent;
  edits: TabContent | null;
  source_sha256: string;
  guitar_file: string | null;
  guitar_sha256: string | null;
  metadata: Record<string, unknown>;
}
