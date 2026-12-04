import { findGuitarChord, songChordLabels } from "../lib/guitarChords";
import type { ChordSegment } from "../lib/types";
import { ChordDiagram } from "./ChordDiagram";
import type { Instrument } from "../lib/instrument";
import { findPianoChord } from "../lib/pianoChords";
import { PianoDiagram } from "./PianoDiagram";

export function SongChordDiagrams({
  chords,
  activeLabel,
  onOpen,
  instrument = "guitar",
}: {
  chords: ChordSegment[];
  activeLabel?: string;
  onOpen: (label?: string) => void;
  instrument?: Instrument;
}) {
  const find = instrument === "piano" ? findPianoChord : findGuitarChord;
  const seen = new Set<string>();
  const labels = songChordLabels(chords.map((c) => c.label)).filter((label) => {
    const id = find(label)?.id ?? label;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  if (!labels.length) return null;
  const activeId = find(activeLabel ?? "")?.id;
  return (
    <details className="song-chord-diagrams">
      <summary>Acordes de la canción</summary>
      <div className="song-diagram-row">
        {labels.map((label) => {
          const chord = findGuitarChord(label);
          const piano =
            instrument === "piano" ? findPianoChord(label) : undefined;
          return (
            <button
              key={label}
              className={`song-diagram-button ${(piano ?? chord)?.id === activeId && activeId ? "active" : ""}`}
              aria-label={`Cómo tocar ${label}`}
              onClick={() => onOpen(label)}
            >
              {piano ? (
                <PianoDiagram label={label} chord={piano} />
              ) : chord && instrument === "guitar" ? (
                <ChordDiagram label={label} voicing={chord.voicings[0]} />
              ) : (
                <span className="missing-chord-diagram">
                  <strong>{label}</strong>
                  <span>Sin diagrama</span>
                </span>
              )}
            </button>
          );
        })}
        <button
          className="text-button all-chords-button"
          onClick={() => onOpen()}
        >
          Ver banco
        </button>
      </div>
    </details>
  );
}
