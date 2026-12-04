import { useId } from "react";
import type { PianoChord } from "../lib/pianoChords";

// C4–B5 contains every root-position triad/seventh in the local catalog.
const whites = [60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 81, 83];
const blackAfter = new Set([0, 2, 5, 7, 9]);

export function PianoDiagram({
  label,
  chord,
}: {
  label: string;
  chord: PianoChord;
}) {
  const id = useId();
  const active = new Set(chord.notes.map((note) => note.midi));
  const names = chord.notes.map((note) => note.name).join(" · ");
  return (
    <svg
      className="piano-diagram"
      viewBox="0 0 280 132"
      role="img"
      aria-labelledby={`${id}-title ${id}-desc`}
    >
      <title id={`${id}-title`}>{`${label}, diagrama de piano`}</title>
      <desc id={`${id}-desc`}>
        Mano derecha: {names}. Mano izquierda: {chord.bass.name}, una octava más
        grave que la zona del acorde.
      </desc>
      <text x="140" y="18" textAnchor="middle" className="diagram-label">
        {label}
      </text>
      {whites.map((midi, i) => (
        <g key={midi}>
          <rect
            data-midi={midi}
            data-active={active.has(midi)}
            className="piano-key white"
            x={i * 20 + 1}
            y="28"
            width="19"
            height="77"
            rx="2"
          />
          {active.has(midi) && (
            <circle cx={i * 20 + 10} cy="90" r="3" className="piano-key-dot" />
          )}
        </g>
      ))}
      {whites.flatMap((midi, i) =>
        blackAfter.has(midi % 12)
          ? [
              <g key={midi + 1}>
                <rect
                  data-midi={midi + 1}
                  data-active={active.has(midi + 1)}
                  className="piano-key black"
                  x={i * 20 + 14}
                  y="28"
                  width="12"
                  height="47"
                  rx="2"
                />
                {active.has(midi + 1) && (
                  <circle
                    cx={i * 20 + 20}
                    cy="64"
                    r="2.5"
                    className="piano-key-dot"
                  />
                )}
              </g>,
            ]
          : [],
      )}
      <text x="140" y="124" textAnchor="middle" className="piano-note-names">
        {names}
      </text>
    </svg>
  );
}
