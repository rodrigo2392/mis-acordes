import { describe, expect, it } from "vitest";
import {
  detectPitch,
  GUITAR_STRINGS,
  PitchTracker,
  parseTunerTargets,
  tunerNote,
  tuningReading,
} from "./tuner";

function tone(hz: number, sampleRate = 48000, harmonics = false) {
  return Float32Array.from({ length: 4096 }, (_, i) => {
    const phase = (2 * Math.PI * hz * i) / sampleRate;
    return (
      0.15 * Math.sin(phase) +
      (harmonics ? 0.3 * Math.sin(2 * phase) + 0.2 * Math.sin(3 * phase) : 0)
    );
  });
}

describe("detector para guitarra", () => {
  for (const rate of [44100, 48000]) {
    for (const hz of [82.4069, 110, 146.8324, 195.9977, 246.9417, 329.6276]) {
      it(`detecta ${hz} Hz a ${rate} Hz sin saltar de octava`, () => {
        const result = detectPitch(tone(hz, rate, true), rate);
        expect(result).not.toBeNull();
        expect(Math.abs(1200 * Math.log2(result! / hz))).toBeLessThan(2);
      });
    }
  }
  it("rechaza silencio, continua y ruido no periódico", () => {
    expect(detectPitch(new Float32Array(4096), 48000)).toBeNull();
    expect(detectPitch(new Float32Array(4096).fill(0.25), 48000)).toBeNull();
    let seed = 123;
    const noise = Float32Array.from({ length: 4096 }, () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
      return (seed / 2147483648) * 0.3;
    });
    expect(detectPitch(noise, 48000)).toBeNull();
  });
  it("no inventa frecuencia con muestras insuficientes o inválidas", () => {
    expect(detectPitch(new Float32Array(100), 48000)).toBeNull();
    expect(detectPitch(tone(110), 0)).toBeNull();
    expect(detectPitch(new Float32Array(4096).fill(NaN), 48000)).toBeNull();
  });
  it("mide cambios pequeños hacia ambos lados", () => {
    for (const hz of [108.421, 111.602]) {
      expect(detectPitch(tone(hz), 48000)).toBeCloseTo(hz, 1);
    }
  });
  it("no confunde notas muy agudas con subarmónicos dentro del rango", () => {
    expect(detectPitch(tone(440), 48000)).toBeCloseTo(440, 0);
    expect(detectPitch(tone(660), 48000)).toBeCloseTo(660, 0);
    expect(detectPitch(tone(60), 48000)).toBeCloseTo(60, 0);
  });
});

describe("dirección por cuerda", () => {
  it("indica subir, bajar y afinada con referencia absoluta", () => {
    expect(tuningReading(108.421, GUITAR_STRINGS[1]).direction).toBe("up");
    expect(tuningReading(111.602, GUITAR_STRINGS[1]).direction).toBe("down");
    expect(tuningReading(110, GUITAR_STRINGS[1]).direction).toBe("tuned");
    expect(tuningReading(110.2, GUITAR_STRINGS[1]).direction).toBe("tuned");
  });
  it("no presenta el Mi agudo como Mi grave afinado", () => {
    expect(tuningReading(329.6276, GUITAR_STRINGS[0]).direction).toBe("other");
    expect(tuningReading(82.4069, GUITAR_STRINGS[5]).direction).toBe("other");
  });
});

describe("notas objetivo personalizadas", () => {
  it("afina la misma señal contra la nota elegida en vez de la estándar", () => {
    const dropD = tunerNote(38);
    expect(dropD.note).toBe("D2");
    expect(dropD.hz).toBeCloseTo(73.4162, 3);
    expect(tuningReading(73.4162, dropD).direction).toBe("tuned");
    expect(tuningReading(73.4162, GUITAR_STRINGS[0]).direction).toBe("up");
    expect(tuningReading(72, dropD).direction).toBe("up");
    expect(tuningReading(75, dropD).direction).toBe("down");
  });
  it("distingue sostenidos/bemoles y octavas por su frecuencia absoluta", () => {
    const flat = tunerNote(39);
    expect(flat.note).toBe("D#2");
    expect(flat.name).toMatch(/Re♯.*Mi♭/);
    expect(flat.hz).toBeCloseTo(77.7817, 3);
    expect(tuningReading(77.7817, flat).direction).toBe("tuned");
    expect(tuningReading(146.8324, tunerNote(38)).direction).toBe("other");
    expect(tuningReading(146.8324, tunerNote(50)).direction).toBe("tuned");
  });
  it("rechaza objetivos fuera del rango detectable o que no sean semitonos", () => {
    expect(tunerNote(32).hz).toBeCloseTo(51.9131, 3);
    expect(tunerNote(83).hz).toBeCloseTo(987.7666, 3);
    for (const invalid of [31, 84, 40.5, NaN, Infinity]) {
      expect(() => tunerNote(invalid)).toThrow();
    }
  });
  it("recupera las seis notas guardadas y descarta preferencias dañadas", () => {
    const custom = [38, 45, 50, 55, 57, 62];
    expect(parseTunerTargets(JSON.stringify(custom))).toEqual(custom);
    for (const invalid of [
      null,
      "bad",
      "null",
      "{}",
      "[38]",
      '[38,45,50,55,57,"62"]',
      "[31,45,50,55,57,62]",
    ]) {
      expect(parseTunerTargets(invalid)).toEqual([40, 45, 50, 55, 59, 64]);
    }
    const restored = parseTunerTargets(null);
    restored[0] = 38;
    expect(parseTunerTargets(null)[0]).toBe(40);
  });
  for (const rate of [44100, 48000]) {
    it(`detecta objetivos alternativos graves y agudos a ${rate} Hz`, () => {
      for (const hz of [51.9131, 73.4162, 77.7817, 293.6648, 987.7666]) {
        const detected = detectPitch(tone(hz, rate, true), rate);
        expect(detected).not.toBeNull();
        expect(Math.abs(1200 * Math.log2(detected! / hz))).toBeLessThan(2);
      }
    });
  }
});

describe("lectura estable", () => {
  it("espera una señal estable, suaviza y caduca al dejar de sonar", () => {
    const tracker = new PitchTracker();
    expect(tracker.update(110, 0)).toBeNull();
    expect(tracker.update(110.1, 80)).toBeNull();
    expect(tracker.update(109.9, 160)).toBeCloseTo(110, 1);
    expect(tracker.update(null, 240)).toBeCloseTo(110, 1);
    expect(tracker.update(null, 800)).toBeNull();
  });
  it("retira un tono anterior cuando cambia bruscamente o se reinicia", () => {
    const tracker = new PitchTracker();
    for (const time of [0, 80, 160]) tracker.update(110, time);
    expect(tracker.update(147, 240)).toBeNull();
    expect(tracker.update(147, 320)).toBeNull();
    expect(tracker.update(147, 400)).toBe(147);
    tracker.reset();
    expect(tracker.update(null, 480)).toBeNull();
  });
});
