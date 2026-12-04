import { describe, expect, it } from "vitest";
import { findPianoChord } from "./pianoChords";
import { guideShift } from "./instrument";

describe("acordes de piano", () => {
  it.each([
    ["C", [60, 64, 67], ["Do", "Mi", "Sol"]],
    ["Am", [69, 72, 76], ["La", "Do", "Mi"]],
    ["Fm", [65, 68, 72], ["Fa", "Lab", "Do"]],
    ["Bb", [70, 74, 77], ["Sib", "Re", "Fa"]],
    ["Cmaj7", [60, 64, 67, 71], ["Do", "Mi", "Sol", "Si"]],
    ["Cm7", [60, 63, 67, 70], ["Do", "Mib", "Sol", "Sib"]],
    ["C#", [61, 65, 68], ["Do#", "Mi#", "Sol#"]],
    ["Re bemol menor", [61, 64, 68], ["Reb", "Fab", "Lab"]],
  ])("calcula teclas y escritura de %s", (label, midi, names) => {
    const chord = findPianoChord(label as string)!;
    expect(chord.notes.map((n) => n.midi)).toEqual(midi);
    expect(chord.notes.map((n) => n.name)).toEqual(names);
  });

  it("respeta el bajo explícito sin alterar las notas de la mano derecha", () => {
    const chord = findPianoChord("C/E")!;
    expect(chord.notes.map((n) => n.midi)).toEqual([60, 64, 67]);
    expect(chord.bass).toEqual({ midi: 52, name: "Mi" });
    expect(findPianoChord("Sib/Fa")?.bass).toEqual({ midi: 53, name: "Fa" });
  });

  it.each(["N", "", "Cdim", "C/no", "C/E/G", "C7extra"])(
    "no inventa teclas para %s",
    (label) => {
      expect(findPianoChord(label)).toBeUndefined();
    },
  );

  it("aplica cejilla solo a guitarra", () => {
    expect(guideShift(4, 2, "guitar")).toBe(2);
    expect(guideShift(4, 2, "piano")).toBe(4);
    expect(guideShift(0, 3, "piano")).toBe(0);
  });
});
