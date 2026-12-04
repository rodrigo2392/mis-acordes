import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { api } from "../lib/ipc";
import { clock } from "../lib/timeline";
import {
  patchTabNote,
  tabPitchName,
  tabPositions,
  validateTab,
} from "../lib/tablature";
import type { SongDocument, TabContent, TabNote } from "../lib/types";
import "../tablature.css";

interface Props {
  song: SongDocument;
  visible: boolean;
  busy: boolean;
  runtimeReady: boolean;
  time: number;
  getTime: () => number;
  onSeek: (ms: number) => void;
  onSaved: (song: SongDocument) => void;
  onDirty: (dirty: boolean) => void;
  onGenerate: (start?: number, end?: number) => Promise<void>;
  onSettings: () => void;
  onListenGuitar: (enabled: boolean) => Promise<void>;
  listeningGuitar: boolean;
  loopStart: number | null;
  loopEnd: number | null;
  notify: (message: string, error?: boolean) => void;
}
const empty = (): TabContent => ({ regions: [], notes: [] });
export function TablaturePanel(p: Props) {
  const effective =
    p.song.tablature?.edits ?? p.song.tablature?.original ?? empty();
  const [draft, setDraft] = useState<TabContent>(() =>
    structuredClone(effective),
  );
  const [pending, setPending] = useState(false),
    [saving, setSaving] = useState(false);
  const [regionId, setRegionId] = useState(effective.regions[0]?.id ?? "");
  const [noteId, setNoteId] = useState<string | null>(null),
    [following, setFollowing] = useState(true);
  const [activeId, setActiveId] = useState<string | null>(null),
    [format, setFormat] = useState("txt");
  const [deleteRegion, setDeleteRegion] = useState(false),
    [listening, setListening] = useState(false);
  const [listeningTarget, setListeningTarget] = useState(false);
  const [error, setError] = useState("");
  const baseRevision = useRef(p.song.tablature_revision ?? 0);
  const scroll = useRef<HTMLDivElement>(null),
    active = useRef<HTMLButtonElement | null>(null);
  const clockRef = useRef(p.getTime);
  clockRef.current = p.getTime;
  const notesRef = useRef(draft.notes);
  notesRef.current = draft.notes;
  const revision = p.song.tablature_revision ?? 0;
  useEffect(() => {
    if (revision === baseRevision.current) return;
    if (pending) {
      setError(
        "La tablatura cambió. Tus cambios siguen aquí; vuelve a abrirla antes de guardarlos.",
      );
      return;
    }
    baseRevision.current = revision;
    const next =
      p.song.tablature?.edits ?? p.song.tablature?.original ?? empty();
    setDraft(structuredClone(next));
    setRegionId((id) =>
      next.regions.some((r) => r.id === id) ? id : (next.regions[0]?.id ?? ""),
    );
    setNoteId(null);
    setError("");
  }, [revision, pending, p.song.tablature]);
  useLayoutEffect(() => p.onDirty(pending), [pending, p.onDirty]);
  useEffect(() => {
    if (!p.visible) return;
    let frame = 0;
    const update = () => {
      const t = clockRef.current();
      const n = notesRef.current.find((n) => n.start_ms <= t && t < n.end_ms);
      setActiveId(n?.id ?? null);
      frame = requestAnimationFrame(update);
    };
    frame = requestAnimationFrame(update);
    return () => cancelAnimationFrame(frame);
  }, [p.visible]);
  const region =
    draft.regions.find((r) => r.id === regionId) ?? draft.regions[0];
  const shown = useMemo(
    () =>
      region
        ? draft.notes.filter(
            (n) => n.start_ms >= region.start_ms && n.start_ms < region.end_ms,
          )
        : [],
    [draft.notes, region],
  );
  const selected = draft.notes.find((n) => n.id === noteId);
  const validation = validateTab(draft, p.song.duration_ms);
  useEffect(() => {
    if (!following || !p.visible || !activeId) return;
    const n = draft.notes.find((n) => n.id === activeId);
    if (!n) return;
    const r = draft.regions.find(
      (r) => r.start_ms <= n.start_ms && n.end_ms <= r.end_ms,
    );
    if (r && r.id !== region?.id) setRegionId(r.id);
  }, [activeId, following, p.visible, draft, region?.id]);
  useLayoutEffect(() => {
    const box = scroll.current,
      node = active.current;
    if (!following || !p.visible || !box || !node) return;
    const b = box.getBoundingClientRect(),
      n = node.getBoundingClientRect();
    if (n.left < b.left + 65 || n.right > b.right - 20)
      box.scrollTo({
        left: box.scrollLeft + n.left - b.left - 100,
        behavior: "instant",
      });
    if (n.top < b.top || n.bottom > b.bottom)
      box.scrollTop += n.top - b.top - 20;
  }, [activeId, following, regionId, p.visible]);
  const change = (next: TabContent) => {
    setDraft(next);
    setPending(true);
    setError("");
  };
  const edit = (patch: Partial<TabNote>) => {
    if (selected) change(patchTabNote(draft, selected.id, patch));
  };
  const revert = () => {
    baseRevision.current = revision;
    setDraft(structuredClone(effective));
    setPending(false);
    setNoteId(null);
    setError("");
  };
  const persist = async () => {
    if (validation) {
      setError(validation);
      return;
    }
    try {
      setSaving(true);
      const saved = await api.saveTablature(
        p.song.id,
        baseRevision.current,
        draft,
      );
      baseRevision.current = saved.tablature_revision ?? 0;
      setPending(false);
      p.onSaved(saved);
      p.notify("Correcciones de tablatura guardadas.");
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  };
  const generate = async (range = false) => {
    if (pending) {
      setError("Guarda las correcciones antes de generar otra tablatura.");
      return;
    }
    try {
      setError("");
      await p.onGenerate(
        range ? (p.loopStart ?? undefined) : undefined,
        range ? (p.loopEnd ?? undefined) : undefined,
      );
    } catch (e) {
      setError(String(e));
    }
  };
  const exportTab = async () => {
    if (pending) {
      setError("Guarda las correcciones antes de exportar.");
      return;
    }
    try {
      const destination = await save({
        title: "Exportar tablatura",
        defaultPath: `${p.song.title.replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")}-tablatura.${format}`,
        filters: [{ name: format.toUpperCase(), extensions: [format] }],
      });
      if (destination) {
        await api.exportTablature(p.song.id, format, destination);
        p.notify("Tablatura exportada con tus correcciones.");
      }
    } catch (e) {
      setError(String(e));
    }
  };
  const addNote = () => {
    if (!region) {
      setError("Añade primero un tramo.");
      return;
    }
    const start = Math.max(
        region.start_ms,
        Math.min(Math.round(p.getTime()), region.end_ms - 1),
      ),
      end = Math.min(start + 200, region.end_ms);
    const position = tabPositions(64).find(
      (pos) =>
        !draft.notes.some(
          (n) =>
            n.string === pos.string && n.start_ms < end && start < n.end_ms,
        ),
    );
    if (!position) {
      setError(
        "Hay notas sostenidas en este punto. Elige otro instante para insertar.",
      );
      return;
    }
    const note: TabNote = {
      id: crypto.randomUUID(),
      start_ms: start,
      end_ms: end,
      midi: 64,
      ...position,
      amplitude: 0.8,
      manually_edited: true,
      pitch_bend_bins: [],
    };
    change({
      ...draft,
      notes: [...draft.notes, note].sort((a, b) => a.start_ms - b.start_ms),
    });
    setNoteId(note.id);
  };
  const addRegion = () => {
    const start = Math.min(
      p.song.duration_ms - 1,
      Math.max(0, Math.round(p.getTime())),
    );
    if (draft.regions.some((r) => r.start_ms <= start && start < r.end_ms)) {
      setError("Ya hay un tramo en este punto. Puedes cambiar sus límites.");
      return;
    }
    const end = Math.min(
      start + 5000,
      p.song.duration_ms,
      ...draft.regions.filter((r) => r.start_ms > start).map((r) => r.start_ms),
    );
    const r = {
      id: crypto.randomUUID(),
      start_ms: start,
      end_ms: end,
      score: 0,
    };
    change({
      ...draft,
      regions: [...draft.regions, r].sort((a, b) => a.start_ms - b.start_ms),
    });
    setRegionId(r.id);
    setNoteId(null);
  };
  if (!p.visible) return null;
  const locked = p.busy || saving;
  const limit = p.song.duration_ms > 600000;
  return (
    <section className="tablature-panel" aria-label="Tablaturas experimentales">
      <p className="setting-note">
        Experimental · revisa las notas y la digitación. Todo se procesa en tu
        equipo.
      </p>
      <div className="tab-controls">
        <button
          className="button"
          disabled={p.busy || pending || !p.runtimeReady || limit}
          onClick={() => void generate()}
        >
          Detectar solos y generar
        </button>
        <button
          className="button"
          disabled={
            p.busy ||
            pending ||
            !p.runtimeReady ||
            limit ||
            p.loopStart === null ||
            p.loopEnd === null ||
            p.loopStart >= p.loopEnd
          }
          onClick={() => void generate(true)}
        >
          Generar tramo A–B
        </button>
        {!p.runtimeReady && (
          <button className="button" onClick={p.onSettings}>
            Elegir motor local
          </button>
        )}
        {p.song.tablature && (
          <>
            <select
              className="text-input tab-export"
              aria-label="Formato de tablatura"
              value={format}
              onChange={(e) => setFormat(e.target.value)}
            >
              <option value="txt">TXT</option>
              <option value="mid">MIDI</option>
              <option value="json">JSON</option>
            </select>
            <button
              className="button"
              disabled={pending || locked}
              onClick={() => void exportTab()}
            >
              Exportar tablatura
            </button>
          </>
        )}
      </div>
      {!p.runtimeReady && (
        <p className="setting-note">
          Selecciona en Ajustes la carpeta preparada del motor de tablaturas.
        </p>
      )}
      {limit && (
        <p className="notice">
          Esta función experimental admite canciones de hasta diez minutos.
        </p>
      )}
      {p.song.tablature?.edits && (
        <p className="setting-note">
          Se muestran tus correcciones guardadas; regenerar conserva estas
          ediciones.
        </p>
      )}
      {pending && (
        <div className="tab-controls">
          <button
            className="button primary"
            disabled={locked || !!validation}
            onClick={() => void persist()}
          >
            Guardar tablatura
          </button>
          <button className="button" disabled={locked} onClick={revert}>
            Descartar cambios
          </button>
          <span>Cambios sin guardar</span>
        </div>
      )}
      {(error || (pending && validation)) && (
        <p className="field-error" role="alert">
          {error || validation}
        </p>
      )}
      {!p.song.tablature ? (
        <p className="tab-empty">
          Genera una tablatura para revisar los posibles solos. También puedes
          elegir un tramo con A–B.
        </p>
      ) : (
        <>
          <div className="tab-controls">
            <label>
              Tramo{" "}
              <select
                className="text-input"
                aria-label="Tramo de tablatura"
                value={region?.id ?? ""}
                onChange={(e) => {
                  setRegionId(e.target.value);
                  setNoteId(null);
                  setFollowing(true);
                  const r = draft.regions.find((r) => r.id === e.target.value);
                  if (r) p.onSeek(r.start_ms);
                }}
              >
                <option value="" disabled>
                  Sin tramos
                </option>
                {draft.regions.map((r, i) => (
                  <option key={r.id} value={r.id}>
                    {i + 1} · {clock(r.start_ms)}–{clock(r.end_ms)}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="button"
              disabled={locked || limit}
              onClick={addRegion}
            >
              Añadir tramo
            </button>
            <button
              className="button"
              aria-pressed={following}
              onClick={() => setFollowing(!following)}
            >
              Seguir nota
            </button>
            {p.song.tablature.guitar_file && (
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={listening ? listeningTarget : p.listeningGuitar}
                  disabled={listening || p.busy}
                  onChange={(e) => {
                    const enabled = e.target.checked;
                    setListeningTarget(enabled);
                    setListening(true);
                    void p
                      .onListenGuitar(enabled)
                      .catch((e) => setError(String(e)))
                      .finally(() => setListening(false));
                  }}
                />{" "}
                Escuchar guitarra
              </label>
            )}
          </div>
          {!draft.regions.length && (
            <p>
              No se detectaron solos. Elige un tramo A–B para generar sus notas
              o añade un tramo manual.
            </p>
          )}
          {region && (
            <>
              <div
                className="tab-sheet"
                ref={scroll}
                tabIndex={0}
                aria-label="Hoja de tablatura"
                onWheel={() => setFollowing(false)}
                onPointerDown={() => setFollowing(false)}
                onKeyDown={(e) => {
                  if (
                    [
                      "ArrowLeft",
                      "ArrowRight",
                      "ArrowUp",
                      "ArrowDown",
                      "PageUp",
                      "PageDown",
                      "Home",
                      "End",
                    ].includes(e.key)
                  )
                    setFollowing(false);
                }}
              >
                <div
                  className="tab-grid"
                  style={{
                    gridTemplateColumns: `54px repeat(${Math.max(1, shown.length)}, 52px)`,
                  }}
                >
                  {["s", "e", "B", "G", "D", "A", "E"].map((name, row) => (
                    <div
                      className="tab-string-label"
                      style={{ gridRow: row + 1, gridColumn: 1 }}
                      key={name}
                    >
                      {name}
                    </div>
                  ))}
                  {shown.map((n, i) => (
                    <div
                      className="tab-note-column"
                      key={n.id}
                      style={{ gridColumn: i + 2, gridRow: "1 / span 7" }}
                    >
                      <span className="tab-time">
                        {(n.start_ms / 1000).toFixed(2)}
                      </span>
                      {[1, 2, 3, 4, 5, 6].map((s) => (
                        <div className="tab-wire" key={s}>
                          {n.string === s && (
                            <button
                              ref={n.id === activeId ? active : undefined}
                              data-tab-note={n.id}
                              className={`${n.id === activeId ? "current-note" : ""} ${noteId === n.id ? "selected-note" : ""}`}
                              aria-label={`${tabPitchName(n.midi)}, cuerda ${s}, traste ${n.fret}, ${clock(n.start_ms)}`}
                              onClick={() => {
                                setNoteId(n.id);
                                p.onSeek(n.start_ms);
                              }}
                            >
                              {n.fret}
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
              {!shown.length && <p>Este tramo todavía no tiene notas.</p>}
              <div className="tab-controls">
                <button className="button" disabled={locked} onClick={addNote}>
                  Añadir nota aquí
                </button>
                <details className="tab-region-edit">
                  <summary>Editar tramo</summary>
                  <div className="tab-controls">
                    <label>
                      Inicio (s)
                      <input
                        className="text-input"
                        aria-label="Inicio del tramo"
                        type="number"
                        step="0.01"
                        value={region.start_ms / 1000}
                        disabled={locked}
                        onChange={(e) =>
                          change({
                            ...draft,
                            regions: draft.regions
                              .map((r) =>
                                r.id === region.id
                                  ? {
                                      ...r,
                                      start_ms: Math.round(
                                        Number(e.target.value) * 1000,
                                      ),
                                    }
                                  : r,
                              )
                              .sort((a, b) => a.start_ms - b.start_ms),
                          })
                        }
                      />
                    </label>
                    <label>
                      Final (s)
                      <input
                        className="text-input"
                        aria-label="Final del tramo"
                        type="number"
                        step="0.01"
                        value={region.end_ms / 1000}
                        disabled={locked}
                        onChange={(e) =>
                          change({
                            ...draft,
                            regions: draft.regions.map((r) =>
                              r.id === region.id
                                ? {
                                    ...r,
                                    end_ms: Math.round(
                                      Number(e.target.value) * 1000,
                                    ),
                                  }
                                : r,
                            ),
                          })
                        }
                      />
                    </label>
                    <button
                      className="button"
                      disabled={locked}
                      onClick={() => setDeleteRegion(true)}
                    >
                      Quitar tramo
                    </button>
                    {deleteRegion && (
                      <>
                        <button
                          className="button danger-button"
                          disabled={locked}
                          onClick={() => {
                            change({
                              regions: draft.regions.filter(
                                (r) => r.id !== region.id,
                              ),
                              notes: draft.notes.filter(
                                (n) =>
                                  n.start_ms < region.start_ms ||
                                  n.start_ms >= region.end_ms,
                              ),
                            });
                            setDeleteRegion(false);
                            setNoteId(null);
                          }}
                        >
                          Quitar tramo y sus notas
                        </button>
                        <button
                          className="button"
                          onClick={() => setDeleteRegion(false)}
                        >
                          Cancelar
                        </button>
                      </>
                    )}
                  </div>
                </details>
              </div>
              {selected && (
                <fieldset className="tab-note-editor" disabled={locked}>
                  <legend>
                    {tabPitchName(selected.midi)} · {clock(selected.start_ms)}
                  </legend>
                  <label>
                    Nota MIDI
                    <input
                      className="text-input"
                      aria-label="Nota MIDI"
                      type="number"
                      min={40}
                      max={86}
                      value={selected.midi}
                      onChange={(e) => edit({ midi: Number(e.target.value) })}
                    />
                  </label>
                  <label>
                    Inicio (s)
                    <input
                      className="text-input"
                      aria-label="Inicio de nota"
                      type="number"
                      min={0}
                      step="0.01"
                      value={selected.start_ms / 1000}
                      onChange={(e) =>
                        edit({
                          start_ms: Math.round(Number(e.target.value) * 1000),
                        })
                      }
                    />
                  </label>
                  <label>
                    Final (s)
                    <input
                      className="text-input"
                      aria-label="Final de nota"
                      type="number"
                      min={0}
                      step="0.01"
                      value={selected.end_ms / 1000}
                      onChange={(e) =>
                        edit({
                          end_ms: Math.round(Number(e.target.value) * 1000),
                        })
                      }
                    />
                  </label>
                  <label>
                    Posición
                    <select
                      className="text-input"
                      aria-label="Cuerda y traste"
                      value={
                        selected.string === null
                          ? ""
                          : `${selected.string},${selected.fret}`
                      }
                      onChange={(e) => {
                        const [string, fret] = e.target.value
                          .split(",")
                          .map(Number);
                        edit({ string, fret });
                      }}
                    >
                      <option value="" disabled>
                        Fuera del mástil
                      </option>
                      {tabPositions(selected.midi).map((pos) => (
                        <option
                          key={pos.string}
                          value={`${pos.string},${pos.fret}`}
                        >
                          Cuerda {pos.string} · traste {pos.fret}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    className="button"
                    onClick={() => {
                      change({
                        ...draft,
                        notes: draft.notes.filter((n) => n.id !== selected.id),
                      });
                      setNoteId(null);
                    }}
                  >
                    Quitar nota
                  </button>
                </fieldset>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
