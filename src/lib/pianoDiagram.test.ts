import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { PianoDiagram } from "../components/PianoDiagram";
import { PianoChordGuide } from "../components/PianoChordGuide";
import { ChordBankDialog } from "../components/ChordBankDialog";
import { findPianoChord } from "./pianoChords";
import { SongChordDiagrams } from "../components/SongChordDiagrams";

it("ilumina exactamente las teclas del acorde y describe las notas", () => {
  const html = renderToStaticMarkup(
    createElement(PianoDiagram, { label: "Fm", chord: findPianoChord("Fm")! }),
  );
  expect(html.match(/data-active="true"/g)).toHaveLength(3);
  for (const midi of [65, 68, 72])
    expect(html).toContain(`data-midi="${midi}" data-active="true"`);
  expect(html).toContain("Fa · Lab · Do");
});

it("limpia el teclado durante N y no sustituye símbolos desconocidos", () => {
  for (const label of ["N", "Cdim"]) {
    const html = renderToStaticMarkup(
      createElement(PianoChordGuide, { label }),
    );
    expect(html).not.toContain('data-active="true"');
    expect(html).not.toContain("Mano derecha");
  }
});

it("el banco en Piano muestra teclas y notas sin controles de trastes", () => {
  const html = renderToStaticMarkup(
    createElement(ChordBankDialog, {
      instrument: "piano",
      initialLabel: "C/E",
      onClose: () => {},
    }),
  );
  expect(html).toContain("Mano izquierda");
  expect(html).toContain("Mi");
  expect(html).toContain('class="piano-diagram"');
  expect(html).not.toContain("Posición siguiente");
  expect(html).not.toContain('class="chord-diagram"');
  expect(html.match(/Mano izquierda: Mi/g)).toHaveLength(2);
});

it("reúne alias del mismo acorde de piano y destaca una sola ficha", () => {
  const chords = ["C/E", "Do/Mi", "C/G"].map((label, i) => ({ label, start_ms: i * 1000, end_ms: (i + 1) * 1000, root: null, quality: null, score: 1, evidence_kind: "manual", engine_version: "test" }));
  const html = renderToStaticMarkup(createElement(SongChordDiagrams, { instrument: "piano", chords, activeLabel: "C/E", onOpen: () => {} }));
  expect(html.match(/aria-label="Cómo tocar/g)).toHaveLength(2);
  expect(html.match(/song-diagram-button active/g)).toHaveLength(1);
});
