import { useCallback, useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Check,
  FolderOpen,
  Guitar,
  Link2,
  LoaderCircle,
  Music2,
  Mic,
  Search,
  Settings2,
  UploadCloud,
  WifiOff,
  X,
} from "lucide-react";
import { api, isTauri } from "./lib/ipc";
import { clock, isFinished } from "./lib/timeline";
import type { Bootstrap, Progress, SongDocument } from "./lib/types";
import { SongWorkspace } from "./components/SongWorkspace";
import { SettingsDialog } from "./components/SettingsDialog";
import { ChordBankDialog } from "./components/ChordBankDialog";
import { TunerDialog } from "./components/TunerDialog";
import { mergeSong } from "./lib/songMerge";
import { DiscardChangesDialog } from "./components/DiscardChangesDialog";
import { useUpdates } from "./components/useUpdates";
import { UpdateBanner } from "./components/UpdateBanner";
import { InstrumentSelect } from "./components/InstrumentSelect";
import { readInstrument, INSTRUMENT_STORAGE_KEY, type Instrument } from "./lib/instrument";

export default function App() {
  const [instrument, setInstrument] = useState<Instrument>(readInstrument);
  useEffect(() => {
    try { localStorage.setItem(INSTRUMENT_STORAGE_KEY, instrument); } catch { /* Preference storage may be unavailable. */ }
  }, [instrument]);
  const [data, setData] = useState<Bootstrap | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [job, setJob] = useState<Progress | null>(null);
  const [toast, setToast] = useState<{
    message: string;
    error: boolean;
  } | null>(null);
  const [startupError, setStartupError] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tunerOpen, setTunerOpen] = useState(false);
  const [chordBank, setChordBank] = useState<{ label?: string } | null>(null);
  const [youtubeOpen, setYoutubeOpen] = useState(false);
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const dirty = useRef(false);
  const [discardQuestion, setDiscardQuestion] = useState<{
    answer: (discard: boolean) => void;
  } | null>(null);
  const discardPending = useRef<Promise<boolean> | null>(null);
  const confirmDiscard = useCallback(() => {
    if (!dirty.current) return Promise.resolve(true);
    if (discardPending.current) return discardPending.current;
    const question = new Promise<boolean>((resolve) => {
      setDiscardQuestion({
        answer: (discard) => {
          discardPending.current = null;
          setDiscardQuestion(null);
          resolve(discard);
        },
      });
    });
    discardPending.current = question;
    return question;
  }, []);
  const ensureCloseGuard = useRef<(() => Promise<void>) | null>(null);
  const completed = useRef(new Set<string>());
  const removed = useRef(new Set<string>());
  const notify = useCallback(
    (message: string, error = false) => setToast({ message, error }),
    [],
  );
  const updates = useUpdates(data?.settings.offline ?? true, data?.settings.auto_download_updates ?? true, !!data, notify);
  const refresh = useCallback(async () => {
    await ensureCloseGuard.current?.();
    const next = await api.bootstrap();
    setData((current) => ({
      ...next,
      songs: next.songs
        .filter((s) => !removed.current.has(s.id))
        .map((s) => {
          const old = current?.songs.find((prior) => prior.id === s.id);
          return old ? mergeSong(old, s) : s;
        }),
    }));
    setJob(
      next.current_job && !isFinished(next.current_job.stage)
        ? next.current_job
        : null,
    );
    setStartupError("");
    return next;
  }, []);
  useEffect(() => {
    let alive = true;
    let unlisten: (() => void) | undefined;
    if (isTauri()) {
      let registration: Promise<void> | undefined;
      let answering = false;
      ensureCloseGuard.current = () =>
        (registration ??= api
          .closeRequested(() => {
            if (!alive || answering) return;
            answering = true;
            void confirmDiscard()
              .then((allow) => {
                if (!alive) return;
                answering = false;
                return api.answerCloseRequest(allow);
              })
              .catch((error) => {
                if (alive) notify(String(error), true);
              });
          })
          .then((dispose) => {
            if (!alive) return dispose();
            unlisten = dispose;
            return api.registerCloseGuard();
          })
          .catch((error) => {
            unlisten?.();
            unlisten = undefined;
            registration = undefined;
            throw error;
          }));
    }
    void (async () => {
      await ensureCloseGuard.current?.();
      if (alive) await refresh();
    })().catch((e) => {
      if (alive) setStartupError(String(e));
    });
    return () => {
      alive = false;
      unlisten?.();
    };
  }, [confirmDiscard, notify, refresh]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.error ? 10000 : 4500);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    let unlisten: (() => void) | undefined;
    void api
      .progress((p) => {
        if (!alive) return;
        if (isFinished(p.stage)) {
          completed.current.add(p.job_id);
          setJob(null);
          notify(
            p.stage === "failed"
              ? p.message
              : p.stage === "cancelled"
                ? "Análisis cancelado."
                : p.stage === "completed_with_warnings"
                  ? "Análisis guardado con avisos."
                  : p.message || "Análisis terminado.",
            p.stage === "failed",
          );
          void refresh().catch((e) => notify(String(e), true));
        } else setJob(p);
      })
      .then((fn) => {
        if (alive) unlisten = fn;
        else fn();
      })
      .catch((e) => notify(String(e), true));
    return () => {
      alive = false;
      unlisten?.();
    };
  }, [notify, refresh]);
  const navigate = useCallback(
    async (id: string | null) => {
      if (!(await confirmDiscard())) return false;
      dirty.current = false;
      setSelected(id);
      return true;
    },
    [confirmDiscard],
  );
  const importPath = useCallback(
    async (path?: string) => {
      if (busy) return;
      if (!isTauri()) {
        notify(
          "Abre la aplicación de escritorio para importar y analizar tus archivos.",
          true,
        );
        return;
      }
      if (!(await confirmDiscard())) return;
      try {
        const chosen =
          path ??
          (await open({
            multiple: false,
            title: "Elige una canción o un video",
            filters: [
              {
                name: "Audio y video",
                extensions: [
                  "mp3",
                  "wav",
                  "flac",
                  "m4a",
                  "aac",
                  "ogg",
                  "opus",
                  "mp4",
                  "mkv",
                  "webm",
                  "mov",
                  "aif",
                  "aiff",
                  "wma",
                ],
              },
              { name: "Todos los archivos", extensions: ["*"] },
            ],
          }));
        if (!chosen || Array.isArray(chosen)) return;
        setBusy(true);
        const song = await api.importFile(chosen);
        await refresh();
        dirty.current = false;
        setSelected(song.id);
        notify("Archivo importado.");
      } catch (e) {
        notify(String(e), true);
      } finally {
        setBusy(false);
      }
    },
    [busy, notify, refresh, confirmDiscard],
  );
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    let dispose: (() => void) | undefined;
    void getCurrentWindow()
      .onDragDropEvent((event) => {
        if (!alive) return;
        if (event.payload.type === "drop") {
          setDrag(false);
          const path = event.payload.paths[0];
          if (path) void importPath(path);
        } else
          setDrag(
            event.payload.type === "enter" || event.payload.type === "over",
          );
      })
      .then((fn) => {
        if (alive) dispose = fn;
        else fn();
      });
    return () => {
      alive = false;
      dispose?.();
    };
  }, [importPath]);
  const startAnalysis = async (song: SongDocument, withLyrics: boolean) => {
    try {
      const queued = await api.analyze(song.id, withLyrics);
      if (!completed.current.has(queued.job_id)) setJob(queued);
    } catch (e) {
      notify(String(e), true);
    }
  };
  const importYoutube = async () => {
    if (!data || busy) return;
    if (!(await confirmDiscard())) return;
    try {
      setBusy(true);
      const song = await api.importYoutube(youtubeUrl);
      setYoutubeOpen(false);
      setYoutubeUrl("");
      await refresh();
      dirty.current = false;
      setSelected(song.id);
      await startAnalysis(song, true);
    } catch (e) {
      notify(String(e), true);
    } finally {
      setBusy(false);
    }
  };
  const toggleOffline = async () => {
    if (!data) return;
    try {
      await api.settings({ ...data.settings, offline: !data.settings.offline });
      await refresh();
    } catch (e) {
      notify(String(e), true);
    }
  };
  const song = data?.songs.find((s) => s.id === selected);
  const visible =
    data?.songs.filter((s) =>
      s.title.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
    ) ?? [];
  return (
    <div className="app-shell">
      <header className="app-toolbar">
        <button
          className="app-title"
          onClick={() => navigate(null)}
          title="Mis Acordes"
        >
          <img src="/app-mark.svg" alt="" />
          <span>Mis Acordes</span>
        </button>
        <div className="toolbar-actions">
          <button
            className="button"
            onClick={() => void importPath()}
            disabled={busy}
          >
            <FolderOpen size={19} />
            {busy ? "Importando…" : "Abrir archivo"}
          </button>
          <button
            className="button"
            onClick={() => setYoutubeOpen(true)}
            disabled={busy}
          >
            <Link2 size={18} /> YouTube
          </button>
        </div>
        <div className="toolbar-spacer" />
        <InstrumentSelect instrument={instrument} onChange={setInstrument} />
        <button className="button" onClick={() => setChordBank({})}>
          <Guitar size={19} /> Acordes
        </button>
        <button className="button" onClick={() => setTunerOpen(true)}>
          <Mic size={19} /> Afinador
        </button>
        <button
          className="offline-toggle"
          aria-pressed={data?.settings.offline ?? true}
          onClick={() => void toggleOffline()}
          title="Permitir o desactivar descargas de YouTube y actualizaciones"
        >
          <WifiOff size={17} />
          {data?.settings.offline ? "Sin conexión" : "Con conexión"}
        </button>
        <button
          className="button"
          aria-label="Abrir ajustes"
          onClick={() => setSettingsOpen(true)}
        >
          <Settings2 size={18} /> Ajustes
        </button>
      </header>
      <UpdateBanner updates={updates} offline={data?.settings.offline ?? true} />
      <aside className="sidebar" aria-label="Canciones">
        <div className="side-heading">
          <strong>Canciones</strong>
          {!!data?.songs.length && <span>{data.songs.length}</span>}
        </div>
        {!!data?.songs.length && (
          <label className="search-field">
            <Search size={17} />
            <input
              placeholder="Buscar"
              aria-label="Buscar canción"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                aria-label="Limpiar búsqueda"
                onClick={() => setQuery("")}
              >
                <X size={16} />
              </button>
            )}
          </label>
        )}
        <div className="song-list">
          {visible.map((s) => (
            <button
              key={s.id}
              className={`song-item ${selected === s.id ? "selected" : ""}`}
              title={s.title}
              onClick={() => navigate(s.id)}
            >
              <Music2 size={18} />
              <span>
                <strong>{s.title}</strong>
                <small>
                  {s.duration_ms ? clock(s.duration_ms) : "Sin analizar"}
                  {s.warnings.length ? " · Con avisos" : ""}
                </small>
              </span>
            </button>
          ))}
          {!visible.length && (
            <p className="sidebar-empty">
              {query ? "Sin resultados" : "No hay canciones"}
            </p>
          )}
        </div>
        {job && (
          <div className="side-job">
            <div>
              <LoaderCircle size={17} className="spin" />
              <strong>Analizando {Math.round(job.fraction * 100)}%</strong>
            </div>
            <p>
              {data?.songs.find((s) => s.id === job.song_id)?.title ??
                "Canción"}
            </p>
            <div className="progress-track">
              <i style={{ width: `${job.fraction * 100}%` }} />
            </div>
            <button
              className="button small"
              onClick={() => {
                void api
                  .cancel(job.job_id)
                  .catch((e) => notify(String(e), true));
              }}
            >
              Cancelar análisis
            </button>
          </div>
        )}
      </aside>
      <main className="main-content">
        {startupError && (
          <div className="notice error-notice">
            <strong>No se pudo abrir la biblioteca.</strong>
            <p>
              {isTauri() ? startupError : "Inicia la aplicación de escritorio."}
            </p>
            <button
              className="button"
              onClick={() =>
                void refresh().catch((e) => setStartupError(String(e)))
              }
            >
              Reintentar
            </button>
          </div>
        )}
        {!data && !startupError ? (
          <div className="empty-workspace">
            <LoaderCircle className="spin" />
            <p>Abriendo biblioteca…</p>
          </div>
        ) : song ? (
          <SongWorkspace
            key={song.id}
            song={song}
            instrument={instrument}
            job={job}
            modelReady={data?.diagnostics.model.available ?? false}
            tablatureReady={data?.diagnostics.tablature?.available ?? false}
            onGenerateTablature={async(start,end)=>{
              const queued=await api.generateTablature(song.id,song.tablature_revision??0,start,end);
              if(!completed.current.has(queued.job_id))setJob(queued);
            }}
            onAnalyze={(withLyrics) => startAnalysis(song, withLyrics)}
            onSaved={(saved) =>
              setData((current) =>
                current
                  ? {
                      ...current,
                      songs: current.songs.map((s) =>
                        s.id === saved.id ? mergeSong(s, saved) : s,
                      ),
                    }
                  : current,
              )
            }
            onDirty={(value) => {
              dirty.current = value;
            }}
            notify={notify}
            onSettings={() => setSettingsOpen(true)}
            onBack={() => navigate(null)}
            onOpenChords={(label) => setChordBank({ label })}
            onDelete={async () => {
              const warning = await api.deleteSong(song.id, song.revision);
              removed.current.add(song.id);
              dirty.current = false;
              setData((current) =>
                current
                  ? {
                      ...current,
                      songs: current.songs.filter((s) => s.id !== song.id),
                    }
                  : current,
              );
              setSelected((current) => (current === song.id ? null : current));
              notify(warning ?? "Canción eliminada.", !!warning);
            }}
            onPrepareStems={async () => {
              const queued = await api.prepareStems(song.id);
              if (!completed.current.has(queued.job_id)) setJob(queued);
            }}
          />
        ) : (
          <div className="empty-workspace">
            <Music2 size={40} strokeWidth={1.2} />
            <h1>
              {data?.songs.length
                ? "Selecciona una canción"
                : "Abre una canción"}
            </h1>
            {!data?.songs.length && (
              <>
                <p>Arrastra un archivo de audio o video aquí.</p>
                <button
                  className="button primary"
                  onClick={() => void importPath()}
                  disabled={busy}
                >
                  <FolderOpen size={19} /> Abrir archivo
                </button>
              </>
            )}
          </div>
        )}
      </main>
      {drag && (
        <div className="drop-overlay">
          <UploadCloud size={45} />
          <h2>Soltar archivo</h2>
        </div>
      )}
      {toast && (
        <div
          className={`toast ${toast.error ? "toast-error" : ""}`}
          role={toast.error ? "alert" : "status"}
        >
          <span>{toast.error ? "!" : <Check size={19} />}</span>
          <p>{toast.message}</p>
          <button aria-label="Cerrar aviso" onClick={() => setToast(null)}>
            <X size={18} />
          </button>
        </div>
      )}
      {settingsOpen && data && (
        <SettingsDialog
          updates={updates}
          settings={data.settings}
          diagnostics={data.diagnostics}
          onClose={() => setSettingsOpen(false)}
          onChanged={async () => {
            await refresh();
          }}
          notify={notify}
        />
      )}
      {discardQuestion && (
        <DiscardChangesDialog onAnswer={discardQuestion.answer} />
      )}
      {chordBank && (
        <ChordBankDialog
          initialLabel={chordBank.label}
          instrument={instrument}
          onInstrumentChange={setInstrument}
          onClose={() => setChordBank(null)}
        />
      )}
      {tunerOpen && <TunerDialog onClose={() => setTunerOpen(false)} />}
      {youtubeOpen && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !busy) setYoutubeOpen(false);
          }}
        >
          <section
            className="dialog youtube-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="youtube-heading"
          >
            <button
              className="dialog-close icon-button"
              aria-label="Cerrar"
              disabled={busy}
              onClick={() => setYoutubeOpen(false)}
            >
              <X size={21} />
            </button>
            <h2 id="youtube-heading">Abrir desde YouTube</h2>
            <label className="field-label" htmlFor="youtube-url">
              Enlace del video
            </label>
            <input
              id="youtube-url"
              autoFocus
              className="text-input"
              type="url"
              value={youtubeUrl}
              onChange={(e) => setYoutubeUrl(e.target.value)}
              placeholder="https://www.youtube.com/watch?v=…"
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  data &&
                  !data.settings.offline &&
                  !busy
                )
                  void importYoutube();
              }}
            />
            {data?.settings.offline && (
              <div className="notice">
                <p>Desactiva «Sin conexión» para descargar.</p>
                <button className="button" onClick={() => void toggleOffline()}>
                  Permitir descargas
                </button>
              </div>
            )}
            <div className="dialog-footer">
              <button
                className="button"
                disabled={busy}
                onClick={() => setYoutubeOpen(false)}
              >
                Cancelar
              </button>
              <button
                className="button primary"
                disabled={
                  !youtubeUrl.trim() ||
                  busy ||
                  !data ||
                  data.settings.offline ||
                  !!job
                }
                onClick={() => void importYoutube()}
              >
                {busy && <LoaderCircle size={18} className="spin" />} Descargar
                y analizar
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
