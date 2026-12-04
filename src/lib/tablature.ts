import type { TabContent, TabNote } from "./types";
const tuning = [64, 59, 55, 50, 45, 40];
export const tabPositions = (midi: number) =>
  tuning.flatMap((base, i) =>
    midi >= base && midi - base <= 22
      ? [{ string: i + 1, fret: midi - base }]
      : [],
  );
export const tabPitchName = (midi: number) =>
  `${["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"][midi % 12]}${Math.floor(midi / 12) - 1}`;
export function patchTabNote(
  content: TabContent,
  id: string,
  patch: Partial<TabNote>,
): TabContent {
  return {
    ...content,
    notes: content.notes
      .map((note) => {
        if (note.id !== id) return note;
        const next = { ...note, ...patch, manually_edited: true };
        if (next.midi !== note.midi) {
          const options = tabPositions(next.midi);
          const p = options.find((p) => p.string === note.string) ?? options[0];
          next.string = p?.string ?? null;
          next.fret = p?.fret ?? null;
        }
        if (
          next.midi !== note.midi ||
          next.start_ms !== note.start_ms ||
          next.end_ms !== note.end_ms
        ) {
          next.pitch_bend_bins = [];
          next.pitch_bend_step_ms = null;
        }
        return next;
      })
      .sort((a, b) => a.start_ms - b.start_ms),
  };
}
export function validateTab(
  content: TabContent,
  duration: number,
): string | null {
  if (!Number.isSafeInteger(duration) || duration <= 0 || duration > 600000)
    return "Las tablaturas experimentales admiten canciones de hasta diez minutos.";
  if (content.notes.length > 20000 || content.regions.length > 256)
    return "La tablatura tiene demasiados elementos.";
  const ids = new Set<string>();
  let end = 0,
    start = 0;
  const strings = Array(6).fill(0);
  const id = (value: string) => {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(value) || ids.has(value)) return false;
    ids.add(value);
    return true;
  };
  for (const r of content.regions) {
    if (
      !id(r.id) ||
      !Number.isSafeInteger(r.start_ms) ||
      !Number.isSafeInteger(r.end_ms) ||
      r.start_ms < end ||
      r.start_ms >= r.end_ms ||
      r.end_ms > duration ||
      !Number.isFinite(r.score) ||
      r.score < 0 ||
      r.score > 1
    )
      return "Revisa los tramos: deben estar ordenados, sin superponerse y dentro de la canción.";
    end = r.end_ms;
  }
  for (const n of content.notes) {
    if (
      !id(n.id) ||
      !Number.isSafeInteger(n.start_ms) ||
      !Number.isSafeInteger(n.end_ms) ||
      n.start_ms < start ||
      n.start_ms >= n.end_ms ||
      n.end_ms > duration ||
      !Number.isInteger(n.midi) ||
      n.midi < 40 ||
      n.midi > 86 ||
      !Number.isFinite(n.amplitude) ||
      n.amplitude < 0 ||
      n.amplitude > 1
    )
      return "Revisa la altura y los tiempos de las notas.";
    if (
      !content.regions.some(
        (r) => r.start_ms <= n.start_ms && n.end_ms <= r.end_ms,
      )
    )
      return "Hay notas fuera de los tramos de tablatura.";
    if (n.string !== null || n.fret !== null) {
      if (
        !Number.isInteger(n.string) ||
        n.string! < 1 ||
        n.string! > 6 ||
        !Number.isInteger(n.fret) ||
        n.fret! < 0 ||
        n.fret! > 22 ||
        tuning[n.string! - 1] + n.fret! !== n.midi ||
        n.start_ms < strings[n.string! - 1]
      )
        return "Revisa la cuerda y el traste; las notas de una misma cuerda no pueden superponerse.";
      strings[n.string! - 1] = n.end_ms;
    }
    if (
      (n.pitch_bend_bins ?? []).some(
        (b) => !Number.isInteger(b) || b < -64 || b > 64,
      ) ||
      (n.pitch_bend_bins?.length ?? 0) > 60000 ||
      (n.pitch_bend_step_ms != null &&
        (!Number.isFinite(n.pitch_bend_step_ms) || n.pitch_bend_step_ms <= 0))
    )
      return "La curva de afinación no es válida.";
    start = n.start_ms;
  }
  return null;
}
