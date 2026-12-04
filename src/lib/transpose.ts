const sharps = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
];
const flats = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
const natural: Record<string, number> = {
  c: 0,
  do: 0,
  d: 2,
  re: 2,
  e: 4,
  mi: 4,
  f: 5,
  fa: 5,
  g: 7,
  sol: 7,
  a: 9,
  la: 9,
  b: 11,
  si: 11,
};

// Paired with crates/core/src/notation.rs and the shared transposition fixture.
const notePattern = String.raw`(sol|do|re|mi|fa|la|si|[a-g])((?:[#b♯♭]|[ \t]+(?:sostenido|bemol))?)`;
const suffixPattern = [
  "major|mayor|minor|menor|dom7|",
  String.raw`(?:maj|min|dim|aug|sus|m|Δ|ø|°|\+|-)?(?:6/9|13|11|[245679])?`,
  String.raw`(?:(?:add|omit|no|[#b♯♭])(?:13|11|[245679])|sus[24]?|alt|\([#b♯♭0-9,+-]+\))*`,
].join("");
const chord = new RegExp(
  String.raw`^${notePattern}[ \t]*:?[ \t]*(${suffixPattern})(?:[ \t]*/[ \t]*${notePattern})?$`,
  "i",
);
const qualities: Record<string, string> = {
  M: "",
  M7: "maj7",
  maj: "",
  maj7: "maj7",
  min7: "m7",
  "-": "m",
  major: "",
  mayor: "",
  minor: "m",
  menor: "m",
  min: "m",
  dom7: "7",
};

export function transposeLabel(
  label: string,
  semitones: number,
  preferFlats: boolean,
): string {
  if (!Number.isInteger(semitones) || (semitones === 0 && !preferFlats))
    return label;
  const trimmed = label.trim();
  const parts = chord.exec(trimmed);
  if (!parts || parts[0] !== trimmed) return label;
  const names = preferFlats ? flats : sharps;
  function note(letter: string, accidental: string) {
    const modifier = accidental.trim().toLowerCase();
    const alteration = ["#", "♯", "sostenido"].includes(modifier)
      ? 1
      : modifier
        ? -1
        : 0;
    return names[
      (natural[letter.toLowerCase()] + alteration + (semitones % 12) + 24) % 12
    ];
  }
  const [, root, accidental, suffix, bass, bassAccidental] = parts;
  return (
    note(root, accidental) +
    (qualities[suffix] ?? qualities[suffix.toLowerCase()] ?? suffix) +
    (bass ? "/" + note(bass, bassAccidental) : "")
  );
}
