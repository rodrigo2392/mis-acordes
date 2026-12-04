import { findGuitarChord, type ChordQuality } from "./guitarChords";

export interface PianoNote {
  midi: number;
  name: string;
}
export interface PianoChord {
  id: string;
  name: string;
  notes: PianoNote[];
  bass: PianoNote;
}
const letters = ["Do", "Re", "Mi", "Fa", "Sol", "La", "Si"];
const natural = [0, 2, 4, 5, 7, 9, 11];
const indices: Record<string, number> = {
  c: 0,
  do: 0,
  d: 1,
  re: 1,
  e: 2,
  mi: 2,
  f: 3,
  fa: 3,
  g: 4,
  sol: 4,
  a: 5,
  la: 5,
  b: 6,
  si: 6,
};
const intervals: Record<ChordQuality, number[]> = {
  major: [0, 4, 7],
  minor: [0, 3, 7],
  "7": [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  m7: [0, 3, 7, 10],
};
const normalize = (label: string) =>
  label
    .trim()
    .replaceAll("♯", "#")
    .replaceAll("♭", "b")
    .replace(/\s+(sostenido|bemol)\b/gi, (_, word: string) =>
      word.toLowerCase() === "sostenido" ? "#" : "b",
    );

function spelling(letter: number, pitch: number) {
  const delta = ((pitch - natural[letter] + 18) % 12) - 6;
  return letters[letter] + (delta < 0 ? "b".repeat(-delta) : "#".repeat(delta));
}

export function findPianoChord(label: string): PianoChord | undefined {
  const parts = normalize(label).split("/");
  if (parts.length > 2) return;
  const chord = findGuitarChord(parts[0]);
  const root = /^(sol|do|re|mi|fa|la|si|[a-g])([#b]?)/i.exec(parts[0]);
  if (!chord || !root) return;
  const rootLetter = indices[root[1].toLowerCase()];
  const notes = intervals[chord.quality].map((step, i) => ({
    midi: 60 + chord.root + step,
    name: spelling((rootLetter + i * 2) % 7, (chord.root + step) % 12),
  }));
  let bass: PianoNote = { midi: 48 + chord.root, name: notes[0].name };
  if (parts.length === 2) {
    const match = /^(sol|do|re|mi|fa|la|si|[a-g])([#b]?)$/i.exec(
      parts[1].trim(),
    );
    if (!match) return;
    const letter = indices[match[1].toLowerCase()];
    const pitch =
      (natural[letter] +
        (match[2] === "#" ? 1 : match[2].toLowerCase() === "b" ? -1 : 0) +
        12) %
      12;
    bass = { midi: 48 + pitch, name: spelling(letter, pitch) };
  }
  return {
    id: chord.id + (parts.length === 2 ? `/${bass.midi % 12}` : ""),
    name: chord.name,
    notes,
    bass,
  };
}
