import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { save } from "@tauri-apps/plugin-dialog";
import {
  ArrowDownToLine,
  ArrowLeft,
  Check,
  History,
  LoaderCircle,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  RotateCw,
  Save,
  X,
  Minus,
  Plus,
  Crosshair,
  Trash2,
} from "lucide-react";
import { api } from "../lib/ipc";
import { activeAt, clock, validateEdits } from "../lib/timeline";
import { chordRepresentatives, readableChords } from "../lib/chordDisplay";
import type {
  ChordSegment,
  LyricSegment,
  Progress,
  SongDocument,
  StemTrack,
  StemName,
} from "../lib/types";
import { SongEditor } from "./SongEditor";
import { ChordSheet } from "./ChordSheet";
import { SongChordDiagrams } from "./SongChordDiagrams";
import { DeleteSongDialog } from "./DeleteSongDialog";
import { useChordPreview } from "./useChordPreview";
import { usePracticeSettings } from "./usePracticeSettings";
import { usePracticeTransport } from "./usePracticeTransport";
import { useStemMixer } from "./useStemMixer";
import { PracticeTools } from "./PracticeTools";
import { TablaturePanel } from "./TablaturePanel";
import { transposeLabel } from "../lib/transpose";
import { beatGrid } from "../lib/practiceTiming";
import { findGuitarChord } from "../lib/guitarChords";
import { auditionRange } from "../lib/practice";
import { guideShift, type Instrument } from "../lib/instrument";
import { PianoChordGuide } from "./PianoChordGuide";

interface Props {
  instrument?: Instrument;
  song: SongDocument;
  job: Progress | null;
  modelReady: boolean;
  onAnalyze: (lyrics: boolean) => Promise<void>;
  onSaved: (song: SongDocument) => void;
  onDirty: (dirty: boolean) => void;
  notify: (message: string, error?: boolean) => void;
  onSettings: () => void;
  onBack: () => void;
  onOpenChords: (label?: string) => void;
  onDelete: () => Promise<void>;
  onPrepareStems: () => Promise<void>;
  tablatureReady: boolean;
  onGenerateTablature:(start?:number,end?:number)=>Promise<void>;
}
export function SongWorkspace({
  instrument = "guitar",
  song,
  job,
  modelReady,
  onAnalyze,
  onSaved,
  onDirty,
  notify,
  onSettings,
  onBack,
  onOpenChords,
  onDelete,
  onPrepareStems,
  tablatureReady,
  onGenerateTablature,
}: Props) {
  const [lyrics, setLyrics] = useState<LyricSegment[]>(
    song.edits.lyrics ?? song.lyrics,
  );
  const [chords, setChords] = useState<ChordSegment[]>(
    song.edits.chords ?? song.chords,
  );
  const [editing, setEditing] = useState(false);
  const [showTablature,setShowTablature]=useState(false);
  const [tabDirty,setTabDirty]=useState(false);
  const [tabAudio,setTabAudio]=useState<string|null>(null);
  const tabAudioRequest=useRef(0);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [withLyrics, setWithLyrics] = useState(true);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [audioSource, setAudioSource] = useState<string | null>(null);
  const [audioError, setAudioError] = useState(false);
  const [rate, setRate] = useState(1);
  const [showHistory, setShowHistory] = useState(false);
  const [showSequence, setShowSequence] = useState(false);
  const [textSize, setTextSize] = useState(20);
  const [following, setFollowing] = useState(true);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [auditionLoop, setAuditionLoop] = useState<{
    start_ms: number;
    end_ms: number;
  } | null>(null);
  const practice = usePracticeSettings(song, onSaved);
  const [exportFormat, setExportFormat] = useState<
    "txt" | "json" | "pdf" | "chordpro"
  >("txt");
  const [tracksRequested, setTracksRequested] = useState(false);
  const [tracks, setTracks] = useState<StemTrack[]>([]);
  const [tracksLoading, setTracksLoading] = useState(false);
  const [tracksError, setTracksError] = useState("");
  const [mixerEnabled, setMixerEnabled] = useState(false);
  const [stemGains, setStemGains] = useState<Record<StemName, number>>({
    vocals: 1,
    bass: 1,
    drums: 1,
    other: 1,
  });
  const {
    bindings: previewBindings,
    preview,
    dismiss: dismissPreview,
  } = useChordPreview(instrument);
  useEffect(dismissPreview, [dismissPreview, editing, song.id, song.revision]);
  const audio = useRef<HTMLAudioElement>(null);
  const playbackSettings = auditionLoop
    ? {
        ...practice.settings,
        loop_enabled: true,
        loop_start_ms: auditionLoop.start_ms,
        loop_end_ms: auditionLoop.end_ms,
      }
    : practice.settings;
  const transport = usePracticeTransport(
    audio,
    playbackSettings,
    song.duration_ms,
  );
  const mixerFailure = useCallback((message: string) => {
    setTracksError(message);
    setMixerEnabled(false);
    setTracks([]);
  }, []);
  const mixer = useStemMixer(
    audio,
    tracks,
    mixerEnabled,
    stemGains,
    mixerFailure,
  );
  const separation = song.analysis.separation as
    | {
        cache_key?: string;
        report_sha256?: string;
        practice?: { cache_key?: string; preparation_id?: string };
      }
    | undefined;
  const cacheKey =
    separation?.practice?.cache_key ??
    (separation?.report_sha256 ? separation.cache_key : undefined);
  useEffect(() => {
    let alive = true;
    setMixerEnabled(false);
    setTracks([]);
    setTracksError("");
    if (!tracksRequested || !cacheKey) {
      setTracksLoading(false);
      return;
    }
    setTracksLoading(true);
    void api
      .stemTracks(song.id)
      .then((next) => {
        if (alive) setTracks(next);
      })
      .catch((error) => {
        if (alive) setTracksError(String(error));
      })
      .finally(() => {
        if (alive) setTracksLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [
    tracksRequested,
    song.id,
    song.audio_path,
    cacheKey,
    separation?.practice?.preparation_id,
    song.analysis.run_id,
  ]);
  useLayoutEffect(
    () => onDirty(dirty || practice.pending || tabDirty),
    [dirty, practice.pending, tabDirty, onDirty],
  );
  const activeJob = job?.song_id === song.id ? job : null;
  const busy = !!activeJob;
  const ready = !!song.audio_path;
  useEffect(() => {
    setLyrics(song.edits.lyrics ?? song.lyrics);
    setChords(song.edits.chords ?? song.chords);
    setDirty(false);
  }, [song.id, song.revision]); // A revision changes only after a durable save.
  useEffect(() => {
    let alive = true;
    setAudioError(false);
    setTime(0);
    setPlaying(false);
    setFollowing(true);
    void api
      .audio(song.id)
      .then((src) => {
        if (alive) setAudioSource(src);
      })
      .catch((e) => {
        if (alive) {
          setAudioError(true);
          notify(String(e), true);
        }
      });
    return () => {
      alive = false;
    };
  }, [song.id, song.audio_path, song.analysis.run_id]);
  useEffect(() => {
    if (audio.current) audio.current.playbackRate = rate;
  }, [rate]);
  const markDirty = () => {
    setDirty(true);
  };
  const viewChords = useMemo(() => {
    const shift = guideShift(practice.settings.transpose, practice.settings.capo, instrument);
    if (!shift && !practice.settings.prefer_flats) return chords;
    return chords.map((c) => ({
      ...c,
      label: transposeLabel(c.label, shift, practice.settings.prefer_flats),
      root: c.root === null ? null : (c.root + shift + 120) % 12,
    }));
  }, [
    chords,
    practice.settings.transpose,
    practice.settings.capo,
    practice.settings.prefer_flats,
    instrument,
  ]);
  const displayChords = useMemo(() => readableChords(viewChords), [viewChords]);
  const pulseLines = useMemo(
    () => beatGrid(practice.settings, song.duration_ms),
    [practice.settings, song.duration_ms],
  );
  const representatives = useMemo(
    () => chordRepresentatives(displayChords),
    [displayChords],
  );
  const sequenceChords = useMemo(
    () => displayChords.filter((c) => representatives.get(c) === c),
    [displayChords, representatives],
  );
  const activeChord = activeAt(displayChords, time);
  const activeCue = activeChord && representatives.get(activeChord);
  const waveform = Array.isArray(song.analysis.waveform)
    ? (song.analysis.waveform as number[])
    : [];
  const validation = validateEdits(song.duration_ms, lyrics, chords);
  const seek = (ms: number) => {
    setAuditionLoop(null);
    if (audio.current && audioSource) {
      const next = Math.max(0, Math.min(ms, song.duration_ms));
      audio.current.currentTime = next / 1000;
      setTime(next);
    }
  };
  const togglePlay = async () => {
    if (!audio.current || !audioSource) return;
    if (playing) {
      audio.current.pause();
    } else {
      try {
        if (practice.settings.metronome_enabled) transport.resumeMetronome();
        await audio.current.play();
      } catch (e) {
        notify(`No se pudo reproducir el audio: ${String(e)}`, true);
      }
    }
  };
  const listenTabGuitar=async(enabled:boolean)=>{
    const request=++tabAudioRequest.current;
    if(!enabled&&tabAudio===null)return;
    const source=enabled?await api.tablatureAudio(song.id):audioSource;
    if(request!==tabAudioRequest.current||!audio.current)return;
    const element=audio.current,position=element.currentTime,resume=!element.paused;
    element.pause();setMixerEnabled(false);
    element.addEventListener("loadedmetadata",()=>{
      if(request!==tabAudioRequest.current)return;
      element.currentTime=Math.min(position,element.duration||position);
      element.playbackRate=rate;
      if(resume)void element.play().catch(error=>notify(String(error),true));
    },{once:true});
    setTabAudio(enabled?source:null);
  };
  useEffect(()=>{
    if(!showTablature){tabAudioRequest.current++;if(tabAudio)void listenTabGuitar(false).catch(e=>notify(String(e),true));}
  },[showTablature]);
  useEffect(()=>{
    tabAudioRequest.current++;
    if(tabAudio)void listenTabGuitar(false).catch(e=>notify(String(e),true));
  },[song.analysis.run_id,song.tablature?.guitar_file]);
  const deleteSong = async () => {
    const element = audio.current;
    const source = element?.getAttribute("src");
    const position = element?.currentTime ?? 0;
    element?.pause();
    element?.removeAttribute("src");
    element?.load();
    setPlaying(false);
    try {
      await onDelete();
    } catch (error) {
      if (element && source && element.isConnected) {
        element.src = source;
        element.addEventListener(
          "loadedmetadata",
          () => {
            element.currentTime = position;
          },
          { once: true },
        );
        element.load();
      }
      throw error;
    }
  };
  const saveChanges = async () => {
    if (validation) {
      notify(validation, true);
      return;
    }
    try {
      setSaving(true);
      const saved = await api.save(song.id, song.revision, {
        lyrics:
          JSON.stringify(lyrics) === JSON.stringify(song.lyrics)
            ? null
            : lyrics,
        chords:
          JSON.stringify(chords) === JSON.stringify(song.chords)
            ? null
            : chords,
      });
      onSaved(saved);
      setDirty(false);
      notify("Tus correcciones quedaron guardadas.");
    } catch (e) {
      notify(String(e), true);
    } finally {
      setSaving(false);
    }
  };
  const exportSong = async (format: "txt" | "json" | "pdf" | "chordpro") => {
    if (practice.pending || tabDirty) {
      notify("Guarda la práctica antes de exportar.", true);
      return;
    }
    try {
      const name = song.title.replace(/[<>:"/\\|?*\x00-\x1F]/g, "_");
      const path = await save({
        title: "Exportar canción",
        defaultPath: `${name}.${format}`,
        filters: [
          {
            name:
              format === "txt"
                ? "Guía de acordes"
                : format === "json"
                  ? "Proyecto JSON"
                  : format === "pdf"
                    ? "PDF"
                    : "ChordPro",
            extensions: [format],
          },
        ],
      });
      if (!path) return;
      await api.export(song.id, format, path, instrument);
      notify("La exportación está guardada.");
    } catch (e) {
      notify(String(e), true);
    }
  };
  const changePractice = (next: typeof practice.settings) => {
    if (
      next.loop_enabled !== practice.settings.loop_enabled ||
      next.loop_start_ms !== practice.settings.loop_start_ms ||
      next.loop_end_ms !== practice.settings.loop_end_ms
    )
      setAuditionLoop(null);
    if (next.metronome_enabled) transport.resumeMetronome();
    practice.change(next);
  };
  const audition = (index: number) => {
    const chord = chords[index];
    if (!chord || !audio.current) return;
    const range = auditionRange(chord, song.duration_ms);
    if (!range) {
      notify("El audio es demasiado corto para repetir este tramo.", true);
      return;
    }
    seek(range.start_ms);
    setAuditionLoop(range);
    if (practice.settings.metronome_enabled) transport.resumeMetronome();
    void audio.current.play().catch((error) => notify(String(error), true));
  };
  const correctChord = async (index: number, label: string) => {
    if (dirty)
      throw new Error(
        "Guarda los cambios del editor antes de corregir otro acorde.",
      );
    const symbol = label.trim();
    if (!symbol) throw new Error("Escribe un acorde.");
    const known = findGuitarChord(symbol);
    const next = chords.map((c, i) =>
      i === index
        ? {
            ...c,
            label: symbol,
            root: known?.root ?? null,
            quality: known?.quality ?? null,
            score: 1,
            evidence_kind: "manual",
            engine_version: "manual",
          }
        : c,
    );
    const saved = await api.save(song.id, song.revision, {
      lyrics: song.edits.lyrics,
      chords: next,
    });
    onSaved(saved);
    notify("Acorde corregido.");
  };
  const seekSection = (time: number) => {
    if (practice.settings.loop_enabled)
      changePractice({ ...practice.settings, loop_enabled: false });
    seek(time);
  };
  return (
    <div className="song-workspace" {...previewBindings}>
      <div className="song-heading">
        <button
          className="icon-button"
          aria-label="Tu biblioteca"
          title="Volver"
          onClick={onBack}
        >
          <ArrowLeft size={21} />
        </button>
        <h1 title={song.title}>{song.title}</h1>
        <div className="song-heading-actions">
          <label className="check-label">
            <input
              type="checkbox"
              aria-label="También transcribir la letra"
              checked={withLyrics}
              disabled={busy}
              onChange={(e) => setWithLyrics(e.target.checked)}
            />{" "}
            Letra
          </label>
          <button
            className="button"
            aria-label={ready ? "Volver a analizar" : "Analizar canción"}
            disabled={!!job || dirty || tabDirty}
            onClick={() => {
              void (async () => {
                await onAnalyze(withLyrics);
              })().catch((e) => notify(String(e), true));
            }}
          >
            {busy ? (
              <LoaderCircle size={18} className="spin" />
            ) : (
              <Play size={17} />
            )}{" "}
            Analizar
          </button>
          {ready && (
            <>
              <button
                className="icon-button"
                aria-label="Historial de revisiones"
                title="Historial"
                onClick={() => setShowHistory(true)}
              >
                <History size={21} />
              </button>
              <select
                className="text-input export-format"
                aria-label="Formato de exportación"
                value={exportFormat}
                onChange={(e) =>
                  setExportFormat(e.target.value as typeof exportFormat)
                }
              >
                <option value="txt">TXT</option>
                <option value="pdf">PDF</option>
                <option value="chordpro">ChordPro</option>
                <option value="json">JSON</option>
              </select>
              <button
                className="button"
                onClick={() => void exportSong(exportFormat)}
                disabled={dirty || tabDirty}
              >
                <ArrowDownToLine size={18} /> Exportar{" "}
                {exportFormat === "chordpro"
                  ? "ChordPro"
                  : exportFormat.toUpperCase()}
              </button>
            </>
          )}
          <button
            className="icon-button danger-icon"
            aria-label="Eliminar canción"
            title={
              busy
                ? "Termina o cancela el análisis antes de eliminar"
                : "Eliminar canción"
            }
            disabled={busy || saving}
            onClick={() => setDeleteOpen(true)}
          >
            <Trash2 size={19} />
          </button>
        </div>
      </div>
      {!!song.warnings.length && (
        <details className="notice warning-notice">
          <summary>
            <strong>Hay detalles para revisar</strong> ({song.warnings.length})
          </summary>
          {song.warnings.map((w, i) => (
            <p key={i}>{w}</p>
          ))}
        </details>
      )}
      {(!ready || busy) && (
        <section className="analysis-panel">
          <div className="analysis-copy">
            {busy ? (
              <>
                <p>{activeJob.message}</p>
                <div className="analysis-progress">
                  <div
                    className="progress-track"
                    role="progressbar"
                    aria-label="Progreso del análisis"
                    aria-valuenow={Math.round(activeJob.fraction * 100)}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <i style={{ width: `${activeJob.fraction * 100}%` }} />
                  </div>
                  <span>{Math.round(activeJob.fraction * 100)}%</span>
                </div>
              </>
            ) : (
              <p>
                Pulsa Analizar para obtener los acordes
                {withLyrics ? " y la letra" : ""}.
              </p>
            )}
            {!busy && withLyrics && !modelReady && (
              <button
                className="text-button model-reminder"
                onClick={onSettings}
              >
                Instalar modelo de letra…
              </button>
            )}
          </div>
          {busy && (
            <button
              className="button"
              onClick={() => {
                void api
                  .cancel(activeJob.job_id)
                  .catch((e) => notify(String(e), true));
              }}
            >
              Cancelar
            </button>
          )}
        </section>
      )}
      {ready && (
        <>
          <section className={`player-card ${instrument === "piano" && !editing && !showTablature ? "has-piano" : ""}`}>
            <button
              className="current-chord"
              aria-label="Ver diagrama del acorde actual"
              data-chord={
                activeChord?.label !== "N" ? activeChord?.label : undefined
              }
              disabled={!activeChord || activeChord.label === "N"}
              onClick={() => onOpenChords(activeChord?.label)}
            >
              <span>Acorde</span>
              <strong data-testid="current-chord">
                {activeChord?.label && activeChord.label !== "N"
                  ? activeChord.label
                  : "—"}
              </strong>
            </button>
            {instrument === "piano" && !editing && !showTablature && <PianoChordGuide label={activeChord?.label} />}
            <div className="player-body">
              <div className="transport">
                <button
                  className="icon-button"
                  aria-label="Retroceder 10 segundos"
                  title="Retroceder 10 s"
                  disabled={!audioSource}
                  onClick={() => seek(time - 10000)}
                >
                  <RotateCcw size={20} />
                </button>
                <button
                  className="play-button"
                  aria-label={playing ? "Pausar" : "Reproducir"}
                  disabled={!audioSource}
                  onClick={() => void togglePlay()}
                >
                  {playing ? (
                    <Pause size={23} fill="currentColor" />
                  ) : (
                    <Play size={23} fill="currentColor" />
                  )}
                </button>
                <button
                  className="icon-button"
                  aria-label="Avanzar 10 segundos"
                  title="Avanzar 10 s"
                  disabled={!audioSource}
                  onClick={() => seek(time + 10000)}
                >
                  <RotateCw size={20} />
                </button>
              </div>
              <div className="waveform">
                <svg
                  viewBox="0 0 1000 86"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  {waveform.length ? (
                    waveform.map((height, i) => (
                      <rect
                        key={i}
                        x={(i * 1000) / waveform.length}
                        y={43 - Math.max(1, height * 35)}
                        width={Math.max(1, 1000 / waveform.length - 1.5)}
                        height={Math.max(2, height * 70)}
                        rx="1"
                        className={
                          i / waveform.length <= time / song.duration_ms
                            ? "wave-played"
                            : "wave-unplayed"
                        }
                      />
                    ))
                  ) : (
                    <path
                      d="M0 43h1000"
                      stroke="currentColor"
                      strokeWidth="1"
                    />
                  )}
                </svg>
                {pulseLines.length > 0 && (
                  <svg
                    viewBox="0 0 1000 86"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                    className="beat-grid"
                  >
                    {pulseLines.map((pulse) => (
                      <line
                        key={pulse.time_ms}
                        data-beat={pulse.accent ? "bar" : "pulse"}
                        x1={(pulse.time_ms / song.duration_ms) * 1000}
                        x2={(pulse.time_ms / song.duration_ms) * 1000}
                        y1="0"
                        y2="86"
                        stroke={pulse.accent ? "#245bb5" : "#7d93b6"}
                        strokeOpacity={pulse.accent ? 0.75 : 0.35}
                        strokeWidth={pulse.accent ? 2 : 1}
                      />
                    ))}
                  </svg>
                )}
                <input
                  className="waveform-seek"
                  type="range"
                  min={0}
                  max={song.duration_ms}
                  step={100}
                  value={Math.min(time, song.duration_ms)}
                  aria-label="Posición de reproducción"
                  disabled={!audioSource}
                  onChange={(e) => seek(Number(e.target.value))}
                />
                <div
                  className="playhead"
                  style={{ left: `${(time / song.duration_ms) * 100}%` }}
                />
              </div>
              <span className="playback-clock">
                {clock(time)} / {clock(song.duration_ms)}
              </span>
              <select
                className="speed-control"
                aria-label="Velocidad de reproducción"
                value={rate}
                onChange={(e) => setRate(Number(e.target.value))}
              >
                <option value={0.75}>0.75×</option>
                <option value={1}>1×</option>
                <option value={1.25}>1.25×</option>
              </select>
              {!!practice.settings.markers.length && (
                <select
                  className="section-jump"
                  aria-label="Ir a sección"
                  value=""
                  onChange={(e) => {
                    const marker = practice.settings.markers.find(
                      (m) => m.id === e.target.value,
                    );
                    if (marker) seekSection(marker.start_ms);
                  }}
                >
                  <option value="">Secciones…</option>
                  {practice.settings.markers.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.title} · {clock(m.start_ms)}
                    </option>
                  ))}
                </select>
              )}
              {practice.settings.metronome_enabled && (
                <span
                  className="metronome-beat"
                  data-testid="metronome-beat"
                  aria-label={`Pulso ${transport.beat}`}
                >
                  {transport.beat || "—"}/{practice.settings.beats_per_bar}
                </span>
              )}
              {audioError && (
                <p className="field-error">
                  No se pudo abrir el audio. Vuelve a analizar la canción.
                </p>
              )}
            </div>
            <audio
              ref={audio}
              src={tabAudio ?? audioSource ?? undefined}
              preload="metadata"
              onTimeUpdate={(e) => setTime(e.currentTarget.currentTime * 1000)}
              onPlay={() => setPlaying(true)}
              onPause={(event) => {
                setPlaying(false);
                if (!event.currentTarget.ended) setAuditionLoop(null);
              }}
              onEnded={() => {
                if (playbackSettings.loop_enabled) return;
                setPlaying(false);
                setTime(song.duration_ms);
              }}
              onError={() => {
                setAudioError(true);
                setPlaying(false);
              }}
            />
          </section>
          {!editing && !showTablature && (
            <PracticeTools
              instrument={instrument}
              settings={practice.settings}
              contentRevision={song.revision}
              onChange={changePractice}
              onSave={async () => {
                await practice.save();
                notify("Práctica guardada.");
              }}
              pending={practice.pending}
              saving={practice.saving}
              busy={busy || saving}
              duration={song.duration_ms}
              getTime={() =>
                audio.current ? audio.current.currentTime * 1000 : time
              }
              onSeek={seekSection}
              onEstimateTempo={() => api.estimateTempo(song.id)}
              onOpenTracks={() => setTracksRequested(true)}
              onPrepareStems={async () => {
                if (dirty)
                  throw new Error(
                    "Guarda las correcciones antes de preparar las pistas.",
                  );
                setTracksError("");
                await onPrepareStems();
              }}
              stems={{
                available: tracks.length === 4,
                loading: tracksLoading || mixer.loading || busy,
                error: tracksError || undefined,
              }}
              mixerEnabled={mixerEnabled}
              onMixerEnabled={(enabled) => {
                setTracksError("");
                setMixerEnabled(enabled);
              }}
              stemGains={stemGains}
              onStemGain={(name, gain) =>
                setStemGains((current) => ({ ...current, [name]: gain }))
              }
              chords={chords}
              onReview={correctChord}
              onAudition={audition}
            />
          )}
          {auditionLoop && (
            <div className="review-loop-status">
              <span>Revisión en bucle</span>
              <button
                className="button small"
                onClick={() => setAuditionLoop(null)}
              >
                Salir del bucle de revisión
              </button>
            </div>
          )}
          {transport.error && <p className="field-error">{transport.error}</p>}
          {editing &&
            (practice.settings.transpose !== 0 ||
              practice.settings.capo !== 0) && (
              <p className="notice">
                Las correcciones se guardan en el tono original.
              </p>
            )}
          {!editing && !showTablature && (
            <SongChordDiagrams
              instrument={instrument}
              chords={viewChords}
              activeLabel={activeChord?.label}
              onOpen={onOpenChords}
            />
          )}
          <div className="results-toolbar">
            <div className="results-tabs">
              <button
                className={!editing && !showTablature ? "selected" : ""}
                aria-label="Acompañamiento"
                onClick={() => {setShowTablature(false);setEditing(false);}}
              >
                Letra y acordes
              </button>
              <button
                className={editing && !showTablature ? "selected" : ""}
                aria-label="Editar resultado"
                disabled={busy}
                onClick={() => {setShowTablature(false);setEditing(true);}}
              >
                <Pencil size={18} /> Editar{dirty ? " *" : ""}
              </button>
              <button className={showTablature?"selected":""} aria-label="Tablaturas experimentales" onClick={()=>{setShowTablature(true);setEditing(false);}}>Tablaturas <small>experimental</small>{tabDirty?" *":""}</button>
            </div>
            <div className="result-actions" style={showTablature?{display:"none"}:undefined}>
              {dirty && (
                <button
                  className="button primary"
                  aria-label="Guardar cambios"
                  disabled={!!validation || saving || busy}
                  onClick={() => void saveChanges()}
                >
                  {saving ? (
                    <LoaderCircle size={18} className="spin" />
                  ) : (
                    <Save size={18} />
                  )}{" "}
                  Guardar
                </button>
              )}
              {!editing && (
                <>
                  <button
                    className="button follow-toggle"
                    aria-label="Seguir acorde actual"
                    aria-pressed={following}
                    disabled={!displayChords.some((c) => c.label !== "N")}
                    title={
                      following
                        ? "Desactivar seguimiento automático"
                        : "Volver al acorde actual y seguirlo"
                    }
                    onClick={() => setFollowing(!following)}
                  >
                    <Crosshair size={17} /> Seguir
                  </button>
                  <button
                    className="button sequence-toggle"
                    aria-pressed={showSequence}
                    onClick={() => setShowSequence(!showSequence)}
                  >
                    Secuencia
                  </button>
                  <div className="text-zoom">
                    <button
                      className="icon-button"
                      aria-label="Reducir texto"
                      disabled={textSize <= 16}
                      onClick={() => setTextSize(Math.max(16, textSize - 2))}
                    >
                      <Minus size={18} />
                    </button>
                    <span>{textSize}</span>
                    <button
                      className="icon-button"
                      aria-label="Aumentar texto"
                      disabled={textSize >= 32}
                      onClick={() => setTextSize(Math.min(32, textSize + 2))}
                    >
                      <Plus size={18} />
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
          <TablaturePanel song={song} visible={showTablature} busy={!!job||saving} runtimeReady={tablatureReady} time={time} getTime={()=>audio.current?audio.current.currentTime*1000:time} onSeek={seek} onSaved={onSaved} onDirty={setTabDirty} onGenerate={onGenerateTablature} onSettings={onSettings} onListenGuitar={listenTabGuitar} listeningGuitar={tabAudio!==null} loopStart={practice.settings.loop_start_ms} loopEnd={practice.settings.loop_end_ms} notify={notify}/>
          {!showTablature && (editing ? (
            <SongEditor
              duration={song.duration_ms}
              lyrics={lyrics}
              chords={chords}
              disabled={busy || saving}
              error={validation}
              onLyrics={(next) => {
                setLyrics(next);
                markDirty();
              }}
              onChords={(next) => {
                setChords(next);
                markDirty();
              }}
              onReset={() => {
                setLyrics(song.lyrics);
                setChords(song.chords);
                markDirty();
              }}
            />
          ) : (
            <div
              className={`results-grid ${showSequence ? "with-sequence" : ""}`}
            >
              <section className="lyrics-card" aria-label="Letra y acordes">
                {!lyrics.length && (
                  <p className="lyrics-info">
                    Sin letra. Puedes añadirla en Editar.
                  </p>
                )}
                <ChordSheet
                  key={song.id}
                  lyrics={lyrics}
                  chords={displayChords}
                  time={time}
                  onSeek={seek}
                  textSize={textSize}
                  follow={following}
                  onFollowChange={setFollowing}
                />
              </section>
              {showSequence && (
                <aside className="chord-sequence">
                  <h2>Secuencia</h2>
                  <div className="sequence-scroll">
                    {sequenceChords.length ? (
                      sequenceChords.map((c, i) => (
                        <button
                          key={i}
                          className={`sequence-row ${c === activeCue ? "active" : ""}`}
                          data-chord={c.label !== "N" ? c.label : undefined}
                          onClick={() => seek(c.start_ms)}
                        >
                          <strong>{c.label === "N" ? "—" : c.label}</strong>
                          <span>{clock(c.start_ms)}</span>
                          <Play size={15} />
                        </button>
                      ))
                    ) : (
                      <p className="sequence-empty">Sin acordes.</p>
                    )}
                  </div>
                </aside>
              )}
            </div>
          ))}
        </>
      )}
      {preview}
      {deleteOpen && (
        <DeleteSongDialog
          title={song.title}
          dirty={dirty || practice.pending || tabDirty}
          onClose={() => setDeleteOpen(false)}
          onConfirm={deleteSong}
        />
      )}
      {showHistory && (
        <RevisionDialog
          song={song}
          onClose={() => setShowHistory(false)}
          onRestored={(saved) => {
            onSaved(saved);
            setShowHistory(false);
            notify("Revisión recuperada.");
          }}
          notify={notify}
        />
      )}
    </div>
  );
}

function RevisionDialog({
  song,
  onClose,
  onRestored,
  notify,
}: {
  song: SongDocument;
  onClose: () => void;
  onRestored: (s: SongDocument) => void;
  notify: (m: string, e?: boolean) => void;
}) {
  const [revisions, setRevisions] = useState<number[]>([]);
  const [preview, setPreview] = useState<SongDocument | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void api
      .revisions(song.id)
      .then(setRevisions)
      .catch((e) => notify(String(e), true));
  }, [song.id]);
  return (
    <div className="modal-backdrop">
      <section
        className="dialog history-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="history-title"
      >
        <button
          className="dialog-close icon-button"
          aria-label="Cerrar historial"
          onClick={onClose}
        >
          <X size={20} />
        </button>
        <h2 id="history-title">Historial</h2>
        <p>
          Revisión actual: {song.revision}. Recuperar una anterior crea una
          nueva corrección.
        </p>
        <div className="history-list">
          {revisions.map((r) => (
            <button
              key={r}
              className={preview?.revision === r ? "selected" : ""}
              onClick={() => {
                void api
                  .revision(song.id, r)
                  .then(setPreview)
                  .catch((e) => notify(String(e), true));
              }}
            >
              <History size={16} />
              <span>Revisión {r}</span>
              <span>Ver resultado →</span>
            </button>
          ))}
        </div>
        {preview && (
          <div className="history-preview">
            <strong>Revisión {preview.revision}</strong>
            <p>
              {preview.chords.length} intervalos de acordes ·{" "}
              {preview.lyrics.length} segmentos de letra
            </p>
            <p>
              {(preview.edits.chords ?? preview.chords)
                .slice(0, 12)
                .map((c) => c.label)
                .join(" · ") || "Sin acordes"}
            </p>
            <button
              className="button primary"
              disabled={busy || !preview.duration_ms}
              onClick={() => {
                setBusy(true);
                void api
                  .save(song.id, song.revision, {
                    lyrics: preview.edits.lyrics ?? preview.lyrics,
                    chords: preview.edits.chords ?? preview.chords,
                  })
                  .then(onRestored)
                  .catch((e) => notify(String(e), true))
                  .finally(() => setBusy(false));
              }}
            >
              {busy ? (
                <LoaderCircle size={15} className="spin" />
              ) : (
                <Check size={15} />
              )}{" "}
              Recuperar esta revisión
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
