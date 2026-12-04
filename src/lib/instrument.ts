export type Instrument = "guitar" | "piano";
export const INSTRUMENT_STORAGE_KEY = "mis-acordes.instrument";

export function guideShift(
  transpose: number,
  capo: number,
  instrument: Instrument,
) {
  return transpose - (instrument === "guitar" ? capo : 0);
}

export function readInstrument(): Instrument {
  try {
    return localStorage.getItem(INSTRUMENT_STORAGE_KEY) === "piano"
      ? "piano"
      : "guitar";
  } catch {
    return "guitar";
  }
}
