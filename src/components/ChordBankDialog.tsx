import { useEffect, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import {
  CHORD_QUALITIES,
  GUITAR_CHORDS,
  findGuitarChord,
} from "../lib/guitarChords";
import { ChordDiagram } from "./ChordDiagram";
import type { Instrument } from "../lib/instrument";
import { findPianoChord } from "../lib/pianoChords";
import { PianoDiagram } from "./PianoDiagram";
import { InstrumentSelect } from "./InstrumentSelect";

export function ChordBankDialog({
  initialLabel,
  onClose,
  instrument = "guitar",
  onInstrumentChange,
}: {
  initialLabel?: string;
  onClose: () => void;
  instrument?: Instrument;
  onInstrumentChange?: (instrument: Instrument) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const initial = findGuitarChord(initialLabel ?? "");
  const [query, setQuery] = useState(initialLabel ?? "");
  const [quality, setQuality] = useState("");
  const [selectedId, setSelectedId] = useState(initial?.id ?? "C");
  const [position, setPosition] = useState(0);
  const exact =
    instrument === "piano" ? findPianoChord(query) : findGuitarChord(query);
  const search = query.trim().toLocaleLowerCase();
  const results = GUITAR_CHORDS.filter(
    (c) =>
      (!quality || c.quality === quality) &&
      (!search ||
        (exact
          ? c.id === exact.id.split("/")[0]
          : c.name.toLocaleLowerCase().includes(search))),
  );
  const selected = results.find((c) => c.id === selectedId) ?? results[0];
  const selectedPosition = selected
    ? Math.min(position, selected.voicings.length - 1)
    : 0;
  const pianoLabel = exact ? query.trim() : (selected?.label ?? "");
  const piano = instrument === "piano" ? findPianoChord(pianoLabel) : undefined;
  useEffect(() => {
    const previous = document.activeElement;
    const element = dialog.current;
    element?.showModal();
    searchInput.current?.focus();
    return () => {
      element?.close();
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className="chord-bank-dialog"
      data-instrument={instrument}
      aria-labelledby="chord-bank-heading"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Tab") return;
        const controls = [
          ...e.currentTarget.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
          ),
        ].filter((control) => control.getClientRects().length > 0);
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          const bounds = e.currentTarget.getBoundingClientRect();
          if (
            e.clientX < bounds.left ||
            e.clientX > bounds.right ||
            e.clientY < bounds.top ||
            e.clientY > bounds.bottom
          )
            onClose();
        }
      }}
    >
      <header className="chord-bank-heading">
        <h2 id="chord-bank-heading">Banco de acordes</h2>
        <button
          className="icon-button"
          aria-label="Cerrar banco de acordes"
          onClick={onClose}
        >
          <X size={21} />
        </button>
      </header>
      {onInstrumentChange && (
        <InstrumentSelect
          instrument={instrument}
          onChange={onInstrumentChange}
        />
      )}
      <p className="chord-bank-tuning">
        {instrument === "piano"
          ? "Piano · Teclas iluminadas y notas del acorde"
          : "Guitarra · Afinación estándar: Mi La Re Sol Si Mi"}
      </p>
      <div className="chord-bank-filters">
        <label className="search-field">
          <Search size={18} />
          <input
            ref={searchInput}
            aria-label="Buscar acorde"
            placeholder="C, F#m, Sib, Do mayor…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPosition(0);
            }}
          />
          {query && (
            <button
              aria-label="Limpiar búsqueda de acordes"
              onClick={() => {
                setQuery("");
                setPosition(0);
              }}
            >
              <X size={17} />
            </button>
          )}
        </label>
        <select
          className="text-input"
          aria-label="Tipo de acorde"
          value={quality}
          onChange={(e) => setQuality(e.target.value)}
        >
          <option value="">Todos los tipos</option>
          {CHORD_QUALITIES.map((q) => (
            <option key={q.id} value={q.id}>
              {q.label}
            </option>
          ))}
        </select>
      </div>
      <div className="chord-bank-body">
        <div
          className="chord-bank-results"
          role="group"
          aria-label="Acordes disponibles"
        >
          {results.length ? (
            results.map((chord) => (
              <button
                key={chord.id}
                className={`chord-bank-item ${selected?.id === chord.id ? "selected" : ""}`}
                aria-label={`Ver ${chord.label}: ${chord.name}`}
                aria-pressed={selected?.id === chord.id}
                onClick={() => {
                  setSelectedId(chord.id);
                  setPosition(0);
                }}
              >
                {instrument === "piano" ? (
                  <PianoDiagram
                    label={exact && piano ? pianoLabel : chord.label}
                    chord={exact && piano ? piano : findPianoChord(chord.label)!}
                  />
                ) : (
                  <ChordDiagram
                    label={chord.label}
                    voicing={chord.voicings[0]}
                  />
                )}
              </button>
            ))
          ) : (
            <p className="chord-bank-empty" role="status">
              Sin diagrama para esta búsqueda. Prueba con C, F#m o Sib.
            </p>
          )}
        </div>
        {selected && (
          <section
            className="chord-bank-detail"
            aria-label="Digitación del acorde"
            aria-live="polite"
          >
            <h3>{selected.name}</h3>
            {piano ? (
              <>
                <PianoDiagram label={pianoLabel} chord={piano} />
                <div className="piano-hands">
                  <p>
                    <span>Mano izquierda</span>
                    <strong>{piano.bass.name}</strong>
                    <small>Bajo</small>
                  </p>
                  <p>
                    <span>Mano derecha</span>
                    <strong>
                      {piano.notes.map((note) => note.name).join(" · ")}
                    </strong>
                    <small>Acorde</small>
                  </p>
                </div>
                <p className="chord-position-caption">
                  El bajo se toca más grave, a la izquierda del acorde.
                </p>
              </>
            ) : (
              <>
                <ChordDiagram
                  label={selected.label}
                  voicing={selected.voicings[selectedPosition]}
                />
                <div className="chord-position-controls">
                  <button
                    className="button small"
                    aria-label="Posición anterior"
                    disabled={selectedPosition === 0}
                    onClick={() => setPosition(selectedPosition - 1)}
                  >
                    Anterior
                  </button>
                  <span>
                    {selectedPosition + 1} / {selected.voicings.length}
                  </span>
                  <button
                    className="button small"
                    aria-label="Posición siguiente"
                    disabled={selectedPosition === selected.voicings.length - 1}
                    onClick={() => setPosition(selectedPosition + 1)}
                  >
                    Siguiente
                  </button>
                </div>
                <p className="chord-position-caption">
                  Posición {selectedPosition + 1} de {selected.voicings.length}
                </p>
                <div className="chord-diagram-key">
                  <p>
                    <b>○</b> Al aire <b>×</b> No tocar
                  </p>
                  <p>
                    1 índice · 2 medio
                    <br />3 anular · 4 meñique
                  </p>
                  <p>
                    La línea gruesa une la cejilla.
                    <br />
                    La cuerda más grave va a la izquierda.
                  </p>
                </div>
              </>
            )}
          </section>
        )}
      </div>
    </dialog>
  );
}
