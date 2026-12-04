import { expect, it } from "vitest";
import { validateTab, patchTabNote, tabPositions } from "./tablature";
import { mergeSong } from "./songMerge";
import type { TabContent, SongDocument } from "./types";
const content = (): TabContent => ({
  regions: [{ id: "r", start_ms: 0, end_ms: 5000, score: 0.8 }],
  notes: [
    {
      id: "n",
      start_ms: 1000,
      end_ms: 1500,
      midi: 64,
      string: 1,
      fret: 0,
      amplitude: 0.8,
      pitch_bend_bins: [0, 1],
    },
  ],
});
it("maps every proposed position to the same original pitch", () => {
  for (let midi = 40; midi <= 86; midi++)
    for (const p of tabPositions(midi))
      expect([64, 59, 55, 50, 45, 40][p.string - 1] + p.fret).toBe(midi);
});
it("corrects pitch and time without changing the original events or stale bend curves", () => {
  const original = content();
  const edited = patchTabNote(original, "n", { midi: 65, end_ms: 1700 });
  expect(validateTab(edited, 5000)).toBeNull();
  expect(edited.notes[0].fret).toBe(1);
  expect(edited.notes[0].pitch_bend_bins).toEqual([]);
  expect(original.notes[0].midi).toBe(64);
  expect(original.notes[0].end_ms).toBe(1500);
});
it("rejects impossible frets, duplicate ids and notes outside the region", () => {
  const impossible = content();
  impossible.notes[0].fret = 8;
  expect(validateTab(impossible, 5000)).not.toBeNull();
  const duplicate = content();
  duplicate.notes.push({ ...duplicate.notes[0] });
  expect(validateTab(duplicate, 5000)).not.toBeNull();
  const outside = content();
  outside.notes[0].end_ms = 5500;
  expect(validateTab(outside, 5000)).not.toBeNull();
});
it("an older bootstrap cannot revert newer tablature even with newer chords", () => {
  const old = {
    revision: 2,
    tablature_revision: 1,
    tablature: { original: content(), edits: null },
  } as SongDocument;
  const next = {
    ...old,
    revision: 1,
    tablature_revision: 3,
    tablature: { ...old.tablature!, edits: content() },
  };
  expect(mergeSong(next, old).tablature_revision).toBe(3);
  expect(mergeSong(next, old).tablature?.edits).toEqual(content());
});
