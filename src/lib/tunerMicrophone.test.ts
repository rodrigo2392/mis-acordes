import { afterEach, expect, it, vi } from "vitest";
import { TunerMicrophone } from "./tunerMicrophone";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function device(id = "default", label = "Micrófono de prueba") {
  const track = {
    label,
    getSettings: () => ({ deviceId: id }),
    readyState: "live",
    onended: null as (() => void) | null,
    stop() {
      this.readyState = "ended";
    },
  };
  return {
    track,
    stream: {
      getTracks: () => [track],
      getAudioTracks: () => [track],
    } as unknown as MediaStream,
  };
}

function audioSystem(failRead = false, hz?: number) {
  const contexts: { closed: boolean; connected: boolean }[] = [];
  class Context {
    closed = false;
    connected = false;
    sampleRate = 48000;
    state = "running";
    constructor() {
      contexts.push(this);
    }
    createMediaStreamSource() {
      return {
        connect: () => {
          this.connected = true;
        },
        disconnect: () => {
          this.connected = false;
        },
      };
    }
    createAnalyser() {
      return {
        fftSize: 4096,
        disconnect() {},
        getFloatTimeDomainData: (data: Float32Array) => {
          if (failRead) throw new Error("Audio input interrupted");
          for (let i = 0; i < data.length; i++)
            data[i] = hz ? 0.1 * Math.sin((2 * Math.PI * hz * i) / 48000) : 0;
        },
      };
    }
    async resume() {}
    async close() {
      this.closed = true;
    }
  }
  vi.stubGlobal("AudioContext", Context);
  return contexts;
}

it("libera permisos resueltos después de detener sin abrir captura", async () => {
  const mic = new TunerMicrophone();
  const { stream, track } = device();
  let grant!: (stream: MediaStream) => void;
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: () =>
        new Promise<MediaStream>((resolve) => {
          grant = resolve;
        }),
    },
  });
  const contexts = audioSystem();
  const pending = mic.start(
    () => {},
    () => {},
  );
  mic.stop();
  grant(stream);
  expect(await pending).toBe(false);
  expect(track.readyState).toBe("ended");
  expect(contexts.every((context) => context.closed)).toBe(true);
});

it("detener libera dispositivo, contexto y ciclo de análisis", async () => {
  vi.useFakeTimers();
  const { stream, track } = device();
  vi.stubGlobal("navigator", {
    mediaDevices: { getUserMedia: async () => stream },
  });
  const contexts = audioSystem();
  const mic = new TunerMicrophone();
  expect(
    await mic.start(
      () => {},
      () => {},
    ),
  ).toBe(true);
  expect(track.readyState).toBe("live");
  mic.stop();
  expect(track.readyState).toBe("ended");
  expect(contexts[0]).toMatchObject({ closed: true, connected: false });
  expect(vi.getTimerCount()).toBe(0);
});

it("explica permiso rechazado y permite reintentar", async () => {
  vi.useFakeTimers();
  const { stream, track } = device();
  let denied = true;
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: async () => {
        if (denied) throw new DOMException("denied", "NotAllowedError");
        return stream;
      },
    },
  });
  audioSystem();
  const messages: string[] = [];
  const mic = new TunerMicrophone();
  expect(
    await mic.start(
      () => {},
      (error) => messages.push(error),
    ),
  ).toBe(false);
  expect(messages[0]).toMatch(/permiso/i);
  denied = false;
  expect(
    await mic.start(
      () => {},
      () => {},
    ),
  ).toBe(true);
  track.onended?.();
  expect(track.readyState).toBe("ended");
  expect(vi.getTimerCount()).toBe(0);
});

it("una concesión antigua no interrumpe una captura nueva", async () => {
  vi.useFakeTimers();
  const old = device(),
    current = device();
  let grantOld!: (stream: MediaStream) => void;
  let calls = 0;
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: () => {
        calls++;
        return calls === 1
          ? new Promise<MediaStream>((resolve) => {
              grantOld = resolve;
            })
          : Promise.resolve(current.stream);
      },
    },
  });
  const contexts = audioSystem();
  const mic = new TunerMicrophone();
  const pending = mic.start(
    () => {},
    () => {},
  );
  mic.stop();
  expect(
    await mic.start(
      () => {},
      () => {},
    ),
  ).toBe(true);
  grantOld(old.stream);
  expect(await pending).toBe(false);
  expect(old.track.readyState).toBe("ended");
  expect(current.track.readyState).toBe("live");
  expect(contexts[0].closed).toBe(false);
  mic.stop();
  expect(current.track.readyState).toBe("ended");
  expect(vi.getTimerCount()).toBe(0);
});

it("un fallo de lectura inicial no deja la interfaz escuchando", async () => {
  vi.useFakeTimers();
  const { stream, track } = device();
  vi.stubGlobal("navigator", {
    mediaDevices: { getUserMedia: async () => stream },
  });
  const contexts = audioSystem(true);
  const messages: string[] = [];
  const mic = new TunerMicrophone();
  expect(
    await mic.start(
      () => {},
      (message) => messages.push(message),
    ),
  ).toBe(false);
  expect(track.readyState).toBe("ended");
  expect(contexts[0].closed).toBe(true);
  expect(messages[0]).toMatch(/interrumpió/);
  expect(vi.getTimerCount()).toBe(0);
});

it("abre el dispositivo exacto elegido y libera el anterior al cambiar", async () => {
  vi.useFakeTimers();
  const first = device("usb-1", "USB guitarra"),
    second = device("usb-2", "Interfaz de audio");
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: async (constraints: MediaStreamConstraints) => {
        const audio = constraints.audio as MediaTrackConstraints;
        return (audio.deviceId as ConstrainDOMStringParameters)?.exact ===
          "usb-1"
          ? first.stream
          : second.stream;
      },
    },
  });
  audioSystem();
  const mic = new TunerMicrophone();
  const active: { deviceId: string; label: string }[] = [];
  expect(
    await mic.start(
      () => {},
      () => {},
      { deviceId: "usb-1", onInput: (input) => active.push(input) },
    ),
  ).toBe(true);
  expect(active.at(-1)).toEqual({ deviceId: "usb-1", label: "USB guitarra" });
  expect(
    await mic.start(
      () => {},
      () => {},
      { deviceId: "usb-2", onInput: (input) => active.push(input) },
    ),
  ).toBe(true);
  expect(active.at(-1)?.deviceId).toBe("usb-2");
  expect(first.track.readyState).toBe("ended");
  expect(second.track.readyState).toBe("live");
  mic.stop();
  expect(second.track.readyState).toBe("ended");
  expect(vi.getTimerCount()).toBe(0);
});

it("explica cuando el micrófono elegido ya no existe sin cambiar a otro", async () => {
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: async () => {
        throw new DOMException("Device not found", "OverconstrainedError");
      },
    },
  });
  audioSystem();
  const mic = new TunerMicrophone(),
    messages: string[] = [];
  expect(
    await mic.start(
      () => {},
      (message) => messages.push(message),
      { deviceId: "removed" },
    ),
  ).toBe(false);
  expect(messages[0]).toMatch(/elegido.*disponible.*otro/i);
});

it("el medidor refleja audio real de entrada y vuelve a cero al detener", async () => {
  vi.useFakeTimers();
  const { stream } = device();
  vi.stubGlobal("navigator", {
    mediaDevices: { getUserMedia: async () => stream },
  });
  audioSystem(false, 110);
  const mic = new TunerMicrophone(),
    levels: number[] = [];
  await mic.start(
    () => {},
    () => {},
    { onLevel: (level) => levels.push(level) },
  );
  expect(levels.at(-1)).toBeGreaterThan(0.06);
  expect(levels.at(-1)).toBeLessThan(0.08);
  mic.stop();
  expect(levels.at(-1)).toBe(0);
});
