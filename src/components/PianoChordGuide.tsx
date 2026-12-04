import { findPianoChord } from "../lib/pianoChords";
import { PianoDiagram } from "./PianoDiagram";

export function PianoChordGuide({ label }: { label?: string }) {
  const chord = findPianoChord(label ?? "");
  return (
    <section className="piano-current-guide" aria-label="Guía de piano">
      {chord ? (
        <>
          <PianoDiagram label={label!} chord={chord} />
          <div className="piano-hands">
            <p>
              <span>Mano izquierda</span>
              <strong>{chord.bass.name}</strong>
              <small>Bajo</small>
            </p>
            <p>
              <span>Mano derecha</span>
              <strong>
                {chord.notes.map((note) => note.name).join(" · ")}
              </strong>
              <small>Acorde</small>
            </p>
          </div>
        </>
      ) : (
        <p className="piano-waiting">
          {!label || label === "N"
            ? "Sin acorde en este tramo"
            : `Sin diagrama de piano para ${label}`}
        </p>
      )}
    </section>
  );
}
