export const GUITAR_STRINGS = [
  { number: 6, name: "Mi", note: "E2", hz: 82.406889, detail: "grave" },
  { number: 5, name: "La", note: "A2", hz: 110, detail: "" },
  { number: 4, name: "Re", note: "D3", hz: 146.832384, detail: "" },
  { number: 3, name: "Sol", note: "G3", hz: 195.997718, detail: "" },
  { number: 2, name: "Si", note: "B3", hz: 246.941651, detail: "" },
  { number: 1, name: "Mi", note: "E4", hz: 329.627557, detail: "agudo" },
] as const;

export type GuitarString = (typeof GUITAR_STRINGS)[number];

const NOTE_NAMES = [
  "Do",
  "Do♯ / Re♭",
  "Re",
  "Re♯ / Mi♭",
  "Mi",
  "Fa",
  "Fa♯ / Sol♭",
  "Sol",
  "Sol♯ / La♭",
  "La",
  "La♯ / Si♭",
  "Si",
];
const NOTE_SYMBOLS = [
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
const STANDARD_TARGETS = [40, 45, 50, 55, 59, 64];
export const TUNER_TARGETS_KEY = "mis-acordes:tuner-targets:v1";

function validTarget(midi: unknown): midi is number {
  return (
    typeof midi === "number" &&
    Number.isInteger(midi) &&
    midi >= 32 &&
    midi <= 83
  );
}

/** Absolute notes within the detector's 50–1000 Hz range (G#1 through B5). */
export function tunerNote(midi: number) {
  if (!validTarget(midi))
    throw new RangeError("Nota fuera del rango del afinador.");
  const octave = Math.floor(midi / 12) - 1;
  return {
    midi,
    octave,
    name: NOTE_NAMES[midi % 12],
    note: `${NOTE_SYMBOLS[midi % 12]}${octave}`,
    hz: 440 * 2 ** ((midi - 69) / 12),
  };
}

export const TUNER_NOTES = Array.from({ length: 52 }, (_, index) =>
  tunerNote(index + 32),
);

export function parseTunerTargets(raw: string | null): number[] {
  try {
    const saved: unknown = raw === null ? null : JSON.parse(raw);
    if (Array.isArray(saved) && saved.length === 6 && saved.every(validTarget))
      return [...saved];
  } catch {
    /* Damaged preferences fall back to standard tuning. */
  }
  return [...STANDARD_TARGETS];
}

export function tuningReading(hz: number, target: { hz: number }) {
  const cents = 1200 * Math.log2(hz / target.hz);
  const direction =
    !Number.isFinite(cents) || Math.abs(cents) > 600
      ? "other"
      : Math.abs(cents) <= 5
        ? "tuned"
        : cents < 0
          ? "up"
          : "down";
  return { cents, direction } as const;
}

/** YIN with a fixed comparison window; retains the fundamental of rich strings. */
export function detectPitch(
  samples: Float32Array,
  sampleRate: number,
): number | null {
  if (
    !Number.isFinite(sampleRate) ||
    sampleRate < 8000 ||
    samples.length < 2048
  )
    return null;
  const window = Math.floor(samples.length / 2);
  let mean = 0;
  for (const sample of samples) mean += sample;
  mean /= samples.length;
  let energy = 0;
  for (const sample of samples) energy += (sample - mean) ** 2;
  if (!Number.isFinite(energy) || Math.sqrt(energy / samples.length) < 0.008)
    return null;

  // Search beyond the tuning targets so an overtight string is not read as
  // a lower subharmonic simply because its true period was out of range.
  const minLag = Math.max(2, Math.floor(sampleRate / 1000));
  const maxLag = Math.min(window - 1, Math.ceil(sampleRate / 50));
  const normalized = new Float32Array(maxLag + 1);
  normalized[0] = 1;
  let cumulative = 0;
  for (let lag = 1; lag <= maxLag; lag++) {
    let difference = 0;
    for (let i = 0; i < window; i++)
      difference += (samples[i] - samples[i + lag]) ** 2;
    cumulative += difference;
    normalized[lag] = cumulative > 0 ? (difference * lag) / cumulative : 1;
  }
  // First convincing valley avoids selecting a later subharmonic.
  for (let lag = minLag; lag < maxLag; lag++) {
    if (normalized[lag] >= 0.12) continue;
    while (lag + 1 < maxLag && normalized[lag + 1] < normalized[lag]) lag++;
    const left = normalized[lag - 1];
    const center = normalized[lag];
    const right = normalized[lag + 1];
    const denominator = left - 2 * center + right;
    const offset = denominator
      ? Math.max(-1, Math.min(1, (left - right) / (2 * denominator)))
      : 0;
    const hz = sampleRate / (lag + offset);
    return hz >= 50 && hz <= 1000 ? hz : null;
  }
  return null;
}

export class PitchTracker {
  private samples: number[] = [];
  private lastSignal = -Infinity;
  private reading: number | null = null;

  reset() {
    this.samples = [];
    this.lastSignal = -Infinity;
    this.reading = null;
  }

  update(hz: number | null, now: number): number | null {
    if (now - this.lastSignal > 450) this.reset();
    if (hz !== null && Number.isFinite(hz) && hz > 0) {
      const previous = this.samples.at(-1);
      if (previous && Math.abs(1200 * Math.log2(hz / previous)) > 70)
        this.reset();
      this.lastSignal = now;
      this.samples.push(hz);
      if (this.samples.length > 5) this.samples.shift();
      if (this.samples.length >= 3) {
        const sorted = [...this.samples].sort((a, b) => a - b);
        this.reading = sorted[Math.floor(sorted.length / 2)];
      }
    }
    return this.reading;
  }
}
