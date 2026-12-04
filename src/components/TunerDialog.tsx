import { useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Mic,
  MicOff,
  RefreshCw,
  X,
} from "lucide-react";
import {
  GUITAR_STRINGS,
  TUNER_NOTES,
  TUNER_TARGETS_KEY,
  parseTunerTargets,
  tunerNote,
  tuningReading,
} from "../lib/tuner";
import { TunerMicrophone } from "../lib/tunerMicrophone";
import { TUNER_INPUT_KEY } from "../lib/microphoneInputs";
import { useMicrophoneInputs } from "./useMicrophoneInputs";
import "../tuner.css";

export function TunerDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const activate = useRef<HTMLButtonElement>(null);
  const microphone = useRef(new TunerMicrophone());
  const [selected, setSelected] = useState(0);
  const {
    inputs,
    loaded: inputsLoaded,
    error: inputError,
    refresh: refreshInputs,
  } = useMicrophoneInputs();
  const seenActiveInput = useRef<string | null>(null);
  const [deviceId, setDeviceId] = useState(() => {
    try {
      const saved = localStorage.getItem(TUNER_INPUT_KEY);
      return saved && saved.length <= 1024 ? saved : "";
    } catch {
      return "";
    }
  });
  const [activeInput, setActiveInput] = useState<{
    deviceId: string;
    label: string;
  } | null>(null);
  const [level, setLevel] = useState(0);
  const [targets, setTargets] = useState(() => {
    try {
      return parseTunerTargets(localStorage.getItem(TUNER_TARGETS_KEY));
    } catch {
      return parseTunerTargets(null);
    }
  });
  const [phase, setPhase] = useState<"idle" | "requesting" | "listening">(
    "idle",
  );
  const [hz, setHz] = useState<number | null>(null);
  const [error, setError] = useState("");
  const live = useRef(false);
  const strings = GUITAR_STRINGS.map((string, index) => {
    const note = tunerNote(targets[index]);
    return {
      ...string,
      ...note,
      detail: note.note === string.note ? string.detail : "",
    };
  });
  const target = strings[selected];
  const standard = strings.every(
    (string, index) => string.note === GUITAR_STRINGS[index].note,
  );
  const reading = hz === null ? null : tuningReading(hz, target);
  const direction = reading?.direction;
  const levelPercent = Math.max(
    0,
    Math.min(100, level > 0 ? ((20 * Math.log10(level) + 60) / 60) * 100 : 0),
  );
  const missingInput =
    !!deviceId && !inputs.some((input) => input.id === deviceId);
  const message =
    phase === "requesting"
      ? "Esperando permiso…"
      : phase === "idle"
        ? "Activa el micrófono"
        : !reading
          ? "Toca la cuerda al aire"
          : direction === "tuned"
            ? "Afinada"
            : direction === "up"
              ? "Sube el tono"
              : direction === "down"
                ? "Baja el tono"
                : "Comprueba la cuerda";

  useEffect(() => {
    try {
      localStorage.setItem(TUNER_TARGETS_KEY, JSON.stringify(targets));
    } catch {
      /* Tuning still works when preference storage is unavailable. */
    }
  }, [targets]);

  useEffect(() => {
    try {
      localStorage.setItem(TUNER_INPUT_KEY, deviceId);
    } catch {
      /* Optional local preference. */
    }
  }, [deviceId]);

  useEffect(() => {
    if (
      phase !== "listening" ||
      !activeInput?.deviceId ||
      !inputsLoaded ||
      inputError
    )
      return;
    if (inputs.some((input) => input.id === activeInput.deviceId)) {
      seenActiveInput.current = activeInput.deviceId;
      return;
    }
    // Only absence of a previously enumerated input confirms unplugging.
    // Browsers can temporarily hide IDs; generated/virtual streams need not
    // appear in the hardware inventory at all. Track.onended also handles loss.
    if (seenActiveInput.current === activeInput.deviceId) {
      microphone.current.stop();
      setPhase("idle");
      setError(
        "El micrófono se desconectó. Selecciona otro dispositivo y vuelve a intentar.",
      );
    }
  }, [activeInput, inputs, inputsLoaded, inputError, phase]);

  const changeTarget = (midi: number) => {
    setTargets((current) =>
      current.map((note, index) => (index === selected ? midi : note)),
    );
    microphone.current.resetPitch();
    setHz(null);
  };

  useEffect(() => {
    live.current = true;
    const previous = document.activeElement;
    const element = dialog.current;
    // Song audio, stem mixer and metronome all follow the main player's pause.
    document.querySelectorAll("audio").forEach((audio) => audio.pause());
    element?.showModal();
    activate.current?.focus();
    const stopWhenHidden = () => {
      if (!document.hidden) return;
      microphone.current.stop();
      setPhase("idle");
    };
    const onPageHide = () => microphone.current.stop();
    document.addEventListener("visibilitychange", stopWhenHidden);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      live.current = false;
      microphone.current.stop();
      document.removeEventListener("visibilitychange", stopWhenHidden);
      window.removeEventListener("pagehide", onPageHide);
      element?.close();
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus();
    };
  }, []);

  const start = async (inputId: string) => {
    setError("");
    setHz(null);
    setLevel(0);
    setActiveInput(null);
    setPhase("requesting");
    const started = await microphone.current.start(
      (value) => {
        if (live.current) setHz(value);
      },
      (message) => {
        if (!live.current) return;
        setError(message);
        setPhase("idle");
      },
      {
        deviceId: inputId,
        onInput: (input) => {
          if (live.current) {
            seenActiveInput.current = null;
            setActiveInput(input);
            void refreshInputs();
          }
        },
        onLevel: (value) => {
          if (live.current) setLevel(value);
        },
      },
    );
    if (started && live.current) setPhase("listening");
  };

  const toggle = () => {
    if (phase === "idle") void start(deviceId);
    else {
      microphone.current.stop();
      setPhase("idle");
    }
  };
  const toggleLabel =
    phase === "idle"
      ? error
        ? "Reintentar micrófono"
        : "Activar micrófono"
      : phase === "requesting"
        ? "Cancelar"
        : "Detener micrófono";

  return (
    <dialog
      ref={dialog}
      className="tuner-dialog"
      aria-labelledby="tuner-heading"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (
          event.clientX < bounds.left ||
          event.clientX > bounds.right ||
          event.clientY < bounds.top ||
          event.clientY > bounds.bottom
        )
          onClose();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Tab") return;
        const controls = [
          ...event.currentTarget.querySelectorAll<HTMLElement>(
            "button:not([disabled]), select:not([disabled])",
          ),
        ];
        const first = controls[0],
          last = controls.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }}
    >
      <header className="tuner-heading">
        <h2 id="tuner-heading">Afinador de guitarra</h2>
        <button
          className="icon-button"
          aria-label="Cerrar afinador"
          onClick={onClose}
        >
          <X size={22} />
        </button>
      </header>
      <p className="tuner-subtitle">
        {standard ? "Afinación estándar" : "Afinación personalizada"} · La = 440
        Hz
      </p>
      <div className="tuner-strings" role="group" aria-label="Elige una cuerda">
        {strings.map((string, index) => (
          <button
            key={string.number}
            type="button"
            className="tuner-string"
            aria-pressed={index === selected}
            aria-label={`Cuerda ${string.number}: ${string.name}${string.detail ? ` ${string.detail}` : ""}`}
            aria-describedby={`tuner-string-note-${string.number}`}
            onClick={() => {
              setSelected(index);
              microphone.current.resetPitch();
              setHz(null);
            }}
          >
            <span>{string.number}ª</span>
            <strong>{string.name.split(" / ")[0]}</strong>
            <span id={`tuner-string-note-${string.number}`}>{string.note}</span>
          </button>
        ))}
      </div>
      <div className="tuner-target-controls">
        <label>
          Objetivo · {target.number}ª cuerda
          <select
            aria-label={`Nota para cuerda ${target.number}`}
            value={target.midi}
            onChange={(event) => changeTarget(Number(event.target.value))}
          >
            {[1, 2, 3, 4, 5].map((octave) => (
              <optgroup key={octave} label={`Octava ${octave}`}>
                {TUNER_NOTES.filter((note) => note.octave === octave).map(
                  (note) => (
                    <option key={note.midi} value={note.midi}>
                      {note.name} {note.octave} ({note.note})
                    </option>
                  ),
                )}
              </optgroup>
            ))}
          </select>
        </label>
        <button
          className="button"
          disabled={standard}
          onClick={() => {
            setTargets(parseTunerTargets(null));
            microphone.current.resetPitch();
            setHz(null);
          }}
        >
          Restablecer estándar
        </button>
      </div>
      <p className="tuner-target">
        {target.number}ª cuerda · {target.name}
        {target.detail ? ` ${target.detail}` : ""} · {target.hz.toFixed(1)} Hz
      </p>
      <div className={`tuner-reading ${reading ? `tuner-${direction}` : ""}`}>
        <div
          className="tuner-instruction"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          {phase === "listening" && direction === "up" ? (
            <ArrowUp />
          ) : phase === "listening" && direction === "down" ? (
            <ArrowDown />
          ) : phase === "listening" && direction === "tuned" ? (
            <Check />
          ) : null}
          <strong>{message}</strong>
        </div>
        <p className="tuner-note" aria-hidden="true">
          {target.name.split(" / ")[0]}
          <span>{target.note}</span>
        </p>
        <div
          className="tuner-meter"
          role="meter"
          aria-label="Desviación del tono en cents"
          aria-valuemin={-50}
          aria-valuemax={50}
          aria-valuenow={
            reading ? Math.round(Math.max(-50, Math.min(50, reading.cents))) : 0
          }
          aria-valuetext={reading ? message : "Sin lectura"}
        >
          <div className="tuner-meter-track">
            <span className="tuner-center-zone" />
            <span className="tuner-center-line" />
            {reading && (
              <i
                style={{
                  left: `${50 + Math.max(-50, Math.min(50, reading.cents)) * 0.92}%`,
                }}
              />
            )}
          </div>
          <div className="tuner-meter-labels">
            <span>Grave</span>
            <span>0 cents</span>
            <span>Agudo</span>
          </div>
        </div>
        <p className="tuner-frequency">
          {hz !== null
            ? `${hz.toFixed(1)} Hz${reading ? ` · ${reading.cents >= 0 ? "+" : ""}${Math.round(reading.cents)} cents${Math.abs(reading.cents) > 50 ? " · Fuera de escala" : ""}` : ""}`
            : "— Hz"}
        </p>
      </div>
      {error && (
        <p className="tuner-error" role="alert">
          {error}
        </p>
      )}
      <p className="tuner-help">Toca la cuerda al aire y deja que suene.</p>
      <label className="tuner-input-label" htmlFor="tuner-input">
        Micrófono
      </label>
      <div className="tuner-input-row">
        <select
          id="tuner-input"
          value={deviceId}
          title={
            inputs.find((input) => input.id === deviceId)?.name ??
            activeInput?.label ??
            "Predeterminado del sistema"
          }
          onChange={(event) => {
            const next = event.target.value;
            setDeviceId(next);
            setError("");
            if (phase !== "idle") void start(next);
          }}
        >
          <option value="">Predeterminado del sistema</option>
          {missingInput && (
            <option value={deviceId}>Micrófono guardado · no disponible</option>
          )}
          {inputs.map((input) => (
            <option key={input.id} value={input.id}>
              {input.name}
            </option>
          ))}
        </select>
        <button
          className="icon-button"
          aria-label="Actualizar micrófonos"
          title="Actualizar micrófonos"
          onClick={() => void refreshInputs()}
        >
          <RefreshCw size={18} />
        </button>
        <button
          ref={activate}
          aria-label={toggleLabel}
          className={`button ${phase === "idle" ? "primary" : ""} tuner-toggle`}
          onClick={toggle}
        >
          {phase === "idle" ? <Mic size={18} /> : <MicOff size={18} />}
          {phase === "idle"
            ? error
              ? "Reintentar"
              : "Activar"
            : phase === "requesting"
              ? "Cancelar"
              : "Detener"}
        </button>
      </div>
      <div className="tuner-input-level">
        <div
          className="tuner-input-level-track"
          role="meter"
          aria-label="Nivel de entrada"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(levelPercent)}
          aria-valuetext={
            phase !== "listening"
              ? "Micrófono detenido"
              : level >= 0.008
                ? "Recibiendo audio"
                : "Sin señal"
          }
        >
          <i style={{ width: `${levelPercent}%` }} />
        </div>
        <span>
          {phase === "listening"
            ? level >= 0.008
              ? "Recibiendo audio"
              : "Sin señal"
            : "Micrófono detenido"}
        </span>
      </div>
      {inputError && <p className="tuner-input-notice">{inputError}</p>}
      {!inputError &&
        inputsLoaded &&
        inputs.length === 0 &&
        phase !== "listening" && (
          <p className="tuner-input-notice">
            Activa el micrófono para ver los dispositivos disponibles.
          </p>
        )}
      <p className="tuner-privacy">
        Audio solo en tu equipo. No se graba ni se envía.
      </p>
    </dialog>
  );
}
