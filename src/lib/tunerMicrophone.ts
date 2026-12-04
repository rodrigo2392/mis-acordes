import { detectPitch, PitchTracker } from "./tuner";

function microphoneError(error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return "No hay permiso para usar el micrófono. Permite el acceso en los ajustes de privacidad del sistema o del navegador y vuelve a intentar.";
  if (name === "NotFoundError")
    return "No se encontró un micrófono. Conecta uno y vuelve a intentar.";
  if (name === "OverconstrainedError")
    return "El micrófono elegido ya no está disponible. Selecciona otro dispositivo y vuelve a intentar.";
  if (name === "NotReadableError" || name === "AbortError")
    return "No se pudo abrir el micrófono. Comprueba la conexión o cierra otra aplicación que lo esté usando.";
  return "No se pudo iniciar el micrófono. Comprueba el dispositivo y vuelve a intentar.";
}

/** Owns the capture lifecycle, including cancellation of a pending permission. */
export class TunerMicrophone {
  private generation = 0;
  private release: (() => void) | null = null;
  private tracker = new PitchTracker();
  private onPitch: ((hz: number | null) => void) | null = null;
  private onLevel: ((level: number) => void) | undefined;

  resetPitch() {
    this.tracker.reset();
    this.onPitch?.(null);
  }

  stop() {
    this.generation++;
    this.release?.();
    this.release = null;
    this.resetPitch();
    this.onPitch = null;
    this.onLevel?.(0);
    this.onLevel = undefined;
  }

  async start(
    onPitch: (hz: number | null) => void,
    onError: (message: string) => void,
    options: {
      deviceId?: string;
      onInput?: (input: { deviceId: string; label: string }) => void;
      onLevel?: (level: number) => void;
    } = {},
  ): Promise<boolean> {
    this.stop();
    const generation = this.generation;
    if (
      !navigator.mediaDevices?.getUserMedia ||
      typeof AudioContext === "undefined"
    ) {
      onError(
        "El micrófono no está disponible en esta ventana. Abre la aplicación de escritorio o un navegador compatible.",
      );
      return false;
    }
    let stream: MediaStream | null = null;
    let context: AudioContext | null = null;
    let source: MediaStreamAudioSourceNode | null = null;
    let analyser: AnalyserNode | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const release = () => {
      clearTimeout(timer);
      for (const track of stream?.getTracks() ?? []) {
        track.onended = null;
        track.stop();
      }
      source?.disconnect();
      analyser?.disconnect();
      if (context && context.state !== "closed")
        void context.close().catch(() => {});
    };
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(options.deviceId
            ? { deviceId: { exact: options.deviceId } }
            : {}),
          channelCount: 1,
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        video: false,
      });
      if (generation !== this.generation) {
        release();
        return false;
      }
      this.release = release;
      this.onPitch = onPitch;
      this.onLevel = options.onLevel;
      context = new AudioContext();
      source = context.createMediaStreamSource(stream);
      analyser = context.createAnalyser();
      analyser.fftSize = 4096;
      source.connect(analyser);
      for (const track of stream.getAudioTracks())
        track.onended = () => {
          if (generation !== this.generation) return;
          this.stop();
          onError("El micrófono se desconectó. Conéctalo y vuelve a intentar.");
        };
      await context.resume();
      if (generation !== this.generation) return false;
      if (
        stream.getAudioTracks().every((track) => track.readyState === "ended")
      )
        throw new DOMException("Disconnected", "NotReadableError");
      const samples = new Float32Array(analyser.fftSize);
      const sampleRate = context.sampleRate;
      const inputTrack = stream.getAudioTracks()[0];
      options.onInput?.({
        deviceId: inputTrack.getSettings().deviceId ?? options.deviceId ?? "",
        label: inputTrack.label,
      });
      const read = () => {
        if (generation !== this.generation) return;
        try {
          analyser!.getFloatTimeDomainData(samples);
          let energy = 0;
          for (const sample of samples) energy += sample * sample;
          this.onLevel?.(Math.sqrt(energy / samples.length));
          onPitch(
            this.tracker.update(
              detectPitch(samples, sampleRate),
              performance.now(),
            ),
          );
          timer = setTimeout(read, 80);
        } catch {
          this.stop();
          onError(
            "Se interrumpió la lectura del micrófono. Vuelve a intentar.",
          );
        }
      };
      read();
      return generation === this.generation;
    } catch (error) {
      release();
      if (generation !== this.generation) return false;
      this.stop();
      onError(microphoneError(error));
      return false;
    }
  }
}
