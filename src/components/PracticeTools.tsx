import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  MAX_BPM,
  MIN_BPM,
  practiceLoop,
  tapTempo,
} from "../lib/practiceTiming";
import { clock } from "../lib/timeline";
import { Minus, Plus, RotateCcw } from "lucide-react";
import type {
  ChordSegment,
  PracticeSettings,
  SongMarker,
  StemName,
  TempoEstimate,
} from "../lib/types";
import "../practice.css";
import type { Instrument } from "../lib/instrument";

interface Props {
  instrument?: Instrument;
  contentRevision?: number;
  settings: PracticeSettings;
  onChange: (settings: PracticeSettings) => void;
  onSave: () => Promise<void>;
  pending: boolean;
  saving: boolean;
  busy: boolean;
  duration: number;
  getTime: () => number;
  onSeek: (ms: number) => void;
  onEstimateTempo: () => Promise<TempoEstimate>;
  onPrepareStems: () => Promise<void>;
  onOpenTracks: () => void;
  stems: { available: boolean; loading: boolean; error?: string };
  mixerEnabled: boolean;
  onMixerEnabled: (enabled: boolean) => void;
  stemGains: Record<StemName, number>;
  onStemGain: (name: StemName, gain: number) => void;
  chords: ChordSegment[];
  onReview: (index: number, label: string) => Promise<void>;
  onAudition: (index: number) => void;
}

type UpdatePractice = (patch: Partial<PracticeSettings>) => void;
type TimeProps = Pick<Props, "settings" | "duration"> & {
  captureTime: () => number;
  update: UpdatePractice;
};
const TABS = [
  "Repetir",
  "Tono",
  "Ritmo",
  "Pistas",
  "Revisar",
  "Secciones",
] as const;
const METERS = ["2/4", "3/4", "4/4", "5/4", "6/8"];
const TRACKS: Record<StemName, string> = {
  vocals: "Voz",
  bass: "Bajo",
  drums: "Batería",
  other: "Otros",
};
const MAX_MARKERS = 256;
const MARKER_TITLE_LENGTH = 80;
const REVIEW_BATCH = 20;

const mediaTime = (time: number, duration: number) =>
  Math.round(Math.max(0, Math.min(time, duration)));

function failure(error: unknown, fallback: string) {
  const message =
    typeof error === "string"
      ? error
      : error instanceof Error
        ? error.message
        : "";
  return message.trim().slice(0, 220) || fallback;
}

export function PracticeTools(props: Props) {
  const { settings, onChange, onSave, pending, saving, busy, duration } = props;
  const [tab, setTab] = useState(0);
  const [saveError, setSaveError] = useState("");
  const id = useId();
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const latest = useRef(settings);
  useLayoutEffect(() => {
    latest.current = settings;
  }, [settings]);

  const update: UpdatePractice = (patch) => {
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setSaveError("");
    onChange(next);
  };

  const selectTab = (index: number) => {
    setTab(index);
    if (TABS[index] === "Pistas") props.onOpenTracks();
  };

  const moveTab = (event: KeyboardEvent<HTMLButtonElement>) => {
    let next: number;
    switch (event.key) {
      case "ArrowRight":
        next = (tab + 1) % TABS.length;
        break;
      case "ArrowLeft":
        next = (tab + TABS.length - 1) % TABS.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = TABS.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    selectTab(next);
    tabs.current[next]?.focus();
  };

  const save = async () => {
    setSaveError("");
    try {
      await onSave();
    } catch (error) {
      setSaveError(
        failure(error, "No se pudieron guardar los ajustes de práctica."),
      );
    }
  };

  const timeProps = {
    settings,
    duration,
    captureTime: () => mediaTime(props.getTime(), duration),
    update,
  };
  const toneDisabled =
    saving || busy || !props.chords.some((chord) => chord.label !== "N");
  const panels = [
    <LoopControls {...timeProps} />,
    <ToneControls settings={settings} update={update} instrument={props.instrument} />,
    <RhythmControls
      {...timeProps}
      busy={busy}
      onEstimateTempo={props.onEstimateTempo}
    />,
    <TrackControls
      busy={busy}
      stems={props.stems}
      mixerEnabled={props.mixerEnabled}
      onMixerEnabled={props.onMixerEnabled}
      stemGains={props.stemGains}
      onStemGain={props.onStemGain}
      onPrepareStems={props.onPrepareStems}
    />,
    <ReviewControls
      key={props.contentRevision}
      chords={props.chords}
      busy={busy}
      onReview={props.onReview}
      onAudition={props.onAudition}
    />,
    <SectionControls {...timeProps} onSeek={props.onSeek} />,
  ];

  return (
    <div className="practice-area">
      <div
        className="transpose-bar"
        role="group"
        aria-label="Transponer acordes"
      >
        <strong>Transponer acordes</strong>
        <div className="transpose-stepper">
          <button
            className="icon-button"
            type="button"
            aria-label="Bajar todos los acordes un semitono"
            title="Bajar todos los acordes un semitono"
            disabled={toneDisabled || settings.transpose <= -12}
            onClick={() =>
              update({ transpose: Math.max(-12, latest.current.transpose - 1) })
            }
          >
            <Minus size={18} />
          </button>
          <output
            aria-label="Transposición actual"
            aria-live="polite"
            aria-atomic="true"
          >
            {settings.transpose > 0
              ? `+${settings.transpose}`
              : settings.transpose}{" "}
            {Math.abs(settings.transpose) === 1 ? "semitono" : "semitonos"}
          </output>
          <button
            className="icon-button"
            type="button"
            aria-label="Subir todos los acordes un semitono"
            title="Subir todos los acordes un semitono"
            disabled={toneDisabled || settings.transpose >= 12}
            onClick={() =>
              update({ transpose: Math.min(12, latest.current.transpose + 1) })
            }
          >
            <Plus size={18} />
          </button>
        </div>
        <button
          className="button small"
          type="button"
          aria-label="Restablecer transposición"
          title="Volver a 0 semitonos; conserva la cejilla"
          disabled={toneDisabled || settings.transpose === 0}
          onClick={() => update({ transpose: 0 })}
        >
          <RotateCcw size={16} /> Restablecer
        </button>
        {settings.capo > 0 && props.instrument !== "piano" && (
          <span className="practice-note">Cejilla: traste {settings.capo}</span>
        )}
        <span className="practice-note">
          El audio conserva su tono original.
        </span>
        {(pending || saving) && (
          <div className="practice-save">
            <button
              className="button primary small"
              type="button"
              disabled={saving || busy}
              onClick={() => void save()}
            >
              {saving ? "Guardando práctica…" : "Guardar práctica"}
            </button>
          </div>
        )}
        {saveError && (
          <p className="field-error" role="alert">
            {saveError}
          </p>
        )}
      </div>
      <details className="practice-tools">
        <summary>
          Herramientas
          {pending && (
            <span className="practice-pending">Cambios sin guardar</span>
          )}
        </summary>
        <div className="practice-body">
          <div
            role="tablist"
            aria-label="Herramientas de práctica"
            className="practice-tabs"
          >
            {TABS.map((label, index) => (
              <button
                key={label}
                id={`${id}-tab-${index}`}
                ref={(element) => {
                  tabs.current[index] = element;
                }}
                type="button"
                role="tab"
                aria-selected={index === tab}
                aria-controls={`${id}-panel-${index}`}
                tabIndex={index === tab ? 0 : -1}
                onClick={() => selectTab(index)}
                onKeyDown={moveTab}
              >
                {label}
              </button>
            ))}
          </div>
          {TABS.map((label, index) => (
            <div
              key={label}
              id={`${id}-panel-${index}`}
              role="tabpanel"
              aria-labelledby={`${id}-tab-${index}`}
              hidden={index !== tab}
            >
              <fieldset className="practice-controls" disabled={saving}>
                {panels[index]}
              </fieldset>
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}

function LoopControls({ settings, duration, captureTime, update }: TimeProps) {
  const { loop_enabled, loop_start_ms, loop_end_ms } = settings;
  const valid = !!practiceLoop({ ...settings, loop_enabled: true }, duration);
  const mark = (edge: "loop_start_ms" | "loop_end_ms") => {
    const patch = { [edge]: captureTime() };
    const inRange = !!practiceLoop(
      { ...settings, ...patch, loop_enabled: true },
      duration,
    );
    update({ ...patch, loop_enabled: loop_enabled && inRange });
  };

  return (
    <>
      <div className="practice-row">
        <button
          className="button small"
          type="button"
          onClick={() => mark("loop_start_ms")}
        >
          Marcar A
        </button>
        <output aria-label="Inicio del bucle">
          {loop_start_ms === null ? "Inicio" : clock(loop_start_ms, true)}
        </output>
        <button
          className="button small"
          type="button"
          onClick={() => mark("loop_end_ms")}
        >
          Marcar B
        </button>
        <output aria-label="Fin del bucle">
          {loop_end_ms === null ? "Fin" : clock(loop_end_ms, true)}
        </output>
        <label className="check-label">
          <input
            type="checkbox"
            checked={loop_enabled}
            disabled={!valid}
            onChange={(event) => update({ loop_enabled: event.target.checked })}
          />
          Repetir A–B
        </label>
        <button
          className="text-button"
          type="button"
          disabled={
            loop_start_ms === null && loop_end_ms === null && !loop_enabled
          }
          onClick={() =>
            update({
              loop_start_ms: null,
              loop_end_ms: null,
              loop_enabled: false,
            })
          }
        >
          Quitar marcas
        </button>
      </div>
      {!valid && (
        <p className="practice-note">Deja al menos 0.5 s entre A y B.</p>
      )}
    </>
  );
}

function ToneControls({
  settings,
  update,
  instrument = "guitar",
}: Pick<Props, "settings" | "instrument"> & { update: UpdatePractice }) {
  return (
    <>
      <div className="practice-row">
        <label>
          Transposición
          <select
            value={settings.transpose}
            onChange={(event) =>
              update({ transpose: Number(event.target.value) })
            }
          >
            {Array.from({ length: 25 }, (_, index) => index - 12).map(
              (semitones) => (
                <option key={semitones} value={semitones}>
                  {semitones > 0 ? `+${semitones}` : semitones} st
                </option>
              ),
            )}
          </select>
        </label>
        {instrument === "guitar" && <label>
          Cejilla
          <select
            value={settings.capo}
            onChange={(event) => update({ capo: Number(event.target.value) })}
          >
            {Array.from({ length: 13 }, (_, fret) => (
              <option key={fret} value={fret}>
                {fret === 0 ? "Sin cejilla" : `Traste ${fret}`}
              </option>
            ))}
          </select>
        </label>}
        <label className="check-label">
          <input
            type="checkbox"
            checked={settings.prefer_flats}
            onChange={(event) => update({ prefer_flats: event.target.checked })}
          />
          Preferir bemoles
        </label>
      </div>
      {instrument === "piano" && settings.capo > 0 && <p className="practice-note">La cejilla guardada solo se aplica en Guitarra.</p>}
    </>
  );
}

function RhythmControls({
  settings,
  duration,
  captureTime,
  update,
  busy,
  onEstimateTempo,
}: TimeProps & Pick<Props, "busy" | "onEstimateTempo">) {
  const {
    bpm,
    beats_per_bar,
    beat_unit,
    beat_offset_ms,
    metronome_enabled,
    show_grid,
  } = settings;
  const taps = useRef<number[]>([]);
  const [estimating, setEstimating] = useState(false);
  const [tempoMessage, setTempoMessage] = useState("");
  const [tempoError, setTempoError] = useState("");
  const currentMeter = `${beats_per_bar}/${beat_unit}`;
  const meters = METERS.includes(currentMeter)
    ? METERS
    : [...METERS, currentMeter];

  const tap = () => {
    setTempoError("");
    setTempoMessage("");
    const result = tapTempo(taps.current, performance.now());
    taps.current = result.taps;
    if (result.bpm !== null) update({ bpm: result.bpm });
  };

  const estimate = async () => {
    taps.current = [];
    setTempoError("");
    setTempoMessage("");
    setEstimating(true);
    try {
      const result = await onEstimateTempo();
      if (result.bpm === null) {
        setTempoMessage("No se encontró un pulso claro.");
        return;
      }
      update({
        bpm: result.bpm,
        beat_offset_ms: mediaTime(result.beat_offset_ms, duration),
      });
      setTempoMessage(
        `Confianza del pulso estimado ${Math.round(result.confidence * 100)} %.`,
      );
    } catch (error) {
      setTempoError(failure(error, "No se pudo estimar el BPM."));
    } finally {
      setEstimating(false);
    }
  };

  return (
    <>
      <div className="practice-row">
        <label>
          BPM
          <NumberField
            value={bpm}
            min={MIN_BPM}
            max={MAX_BPM}
            step="any"
            disabled={estimating}
            onChange={(next) => {
              taps.current = [];
              setTempoMessage("");
              setTempoError("");
              update({
                bpm: next,
                metronome_enabled: next !== null && metronome_enabled,
              });
            }}
            onInvalid={() =>
              setTempoError(`Introduce un BPM entre ${MIN_BPM} y ${MAX_BPM}.`)
            }
          />
        </label>
        <button
          className="button small"
          type="button"
          disabled={estimating}
          onClick={tap}
        >
          Marcar pulso
        </button>
        <button
          className="button small"
          type="button"
          disabled={estimating || busy}
          onClick={() => void estimate()}
        >
          {estimating ? "Estimando BPM…" : "Estimar BPM"}
        </button>
        <label>
          Compás
          <select
            value={currentMeter}
            onChange={(event) => {
              const [beats, unit] = event.target.value.split("/").map(Number);
              update({ beats_per_bar: beats, beat_unit: unit });
            }}
          >
            {meters.map((meter) => (
              <option key={meter} value={meter}>
                {meter}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="practice-row">
        <label>
          Primer pulso (s)
          <NumberField
            value={beat_offset_ms / 1000}
            min={0}
            max={duration / 1000}
            step={0.001}
            disabled={estimating}
            onChange={(next) => {
              if (next !== null)
                update({ beat_offset_ms: Math.round(next * 1000) });
            }}
            onInvalid={() =>
              setTempoError("El primer pulso debe estar dentro de la canción.")
            }
          />
        </label>
        <button
          className="button small"
          type="button"
          disabled={estimating}
          onClick={() => update({ beat_offset_ms: captureTime() })}
        >
          Fijar primer pulso aquí
        </button>
        <label className="check-label">
          <input
            type="checkbox"
            checked={metronome_enabled}
            disabled={bpm === null && !metronome_enabled}
            onChange={(event) =>
              update({ metronome_enabled: event.target.checked })
            }
          />
          Metrónomo
        </label>
        <label className="check-label">
          <input
            type="checkbox"
            checked={show_grid}
            onChange={(event) => update({ show_grid: event.target.checked })}
          />
          Mostrar rejilla
        </label>
      </div>
      {tempoError && (
        <p className="field-error" role="alert">
          {tempoError}
        </p>
      )}
      {tempoMessage && (
        <p className="practice-note" role="status">
          {tempoMessage}
        </p>
      )}
    </>
  );
}

function NumberField({
  value,
  min,
  max,
  step,
  disabled,
  onChange,
  onInvalid,
}: {
  value: number | null;
  min: number;
  max: number;
  step: number | "any";
  disabled?: boolean;
  onChange: (next: number | null) => void;
  onInvalid: () => void;
}) {
  const [draft, setDraft] = useState<string>();
  const numberValue = (input: HTMLInputElement) =>
    input.value !== "" &&
    Number.isFinite(input.valueAsNumber) &&
    input.valueAsNumber >= min &&
    input.valueAsNumber <= max
      ? input.valueAsNumber
      : null;

  return (
    <input
      type="number"
      value={draft ?? value ?? ""}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      onChange={(event) => {
        const input = event.currentTarget;
        setDraft(input.value);
        const next = numberValue(input);
        if (next !== null) onChange(next);
      }}
      onBlur={(event) => {
        if (draft === undefined) return;
        const input = event.currentTarget;
        if (!input.validity.badInput && input.value === "") onChange(null);
        else if (numberValue(input) === null) onInvalid();
        setDraft(undefined);
      }}
    />
  );
}

function TrackControls({
  busy,
  stems,
  mixerEnabled,
  onMixerEnabled,
  stemGains,
  onStemGain,
  onPrepareStems,
}: Pick<
  Props,
  | "busy"
  | "stems"
  | "mixerEnabled"
  | "onMixerEnabled"
  | "stemGains"
  | "onStemGain"
  | "onPrepareStems"
>) {
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState("");
  const prepare = async () => {
    setError("");
    setPreparing(true);
    try {
      await onPrepareStems();
    } catch (cause) {
      setError(failure(cause, "No se pudieron preparar las pistas."));
    } finally {
      setPreparing(false);
    }
  };

  return (
    <>
      <div className="practice-row">
        {!stems.available && (
          <button
            className="button small"
            type="button"
            disabled={busy || preparing || stems.loading}
            onClick={() => void prepare()}
          >
            {preparing || stems.loading
              ? "Preparando pistas…"
              : "Preparar pistas"}
          </button>
        )}
        <label className="check-label">
          <input
            type="checkbox"
            checked={mixerEnabled}
            disabled={!stems.available && !mixerEnabled}
            onChange={(event) => onMixerEnabled(event.target.checked)}
          />
          Mezclar pistas
        </label>
        {stems.available && stems.loading && (
          <span className="practice-note" role="status">
            Cargando pistas…
          </span>
        )}
      </div>
      {stems.available && (
        <div className="practice-tracks">
          {(Object.keys(TRACKS) as StemName[]).map((track) => (
            <label key={track}>
              <span>{TRACKS[track]}</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                aria-label={`Volumen de ${TRACKS[track].toLowerCase()}`}
                aria-valuetext={`${Math.round(stemGains[track] * 100)} %`}
                value={stemGains[track]}
                disabled={!mixerEnabled}
                onChange={(event) =>
                  onStemGain(track, Number(event.target.value))
                }
              />
              <output aria-hidden="true">
                {Math.round(stemGains[track] * 100)} %
              </output>
            </label>
          ))}
        </div>
      )}
      {(error || stems.error) && (
        <p className="field-error" role="alert">
          {error || stems.error}
        </p>
      )}
    </>
  );
}

function ReviewControls({
  chords,
  busy,
  onReview,
  onAudition,
}: Pick<Props, "chords" | "busy" | "onReview" | "onAudition">) {
  const [limit, setLimit] = useState(REVIEW_BATCH);
  const [selected, setSelected] = useState<number | null>(null);
  const [label, setLabel] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const candidates = useMemo(
    () =>
      chords.flatMap((chord, index) => {
        if (
          chord.evidence_kind === "manual" ||
          chord.evidence_kind === "silence"
        )
          return [];
        if (
          chord.label === "N"
            ? chord.evidence_kind === "ambiguous"
            : chord.score < 0.62
        ) {
          return [{ chord, index }];
        }
        return [];
      }),
    [chords],
  );

  const correct = async (index: number) => {
    const next = label.trim();
    if (!next) return;
    setError("");
    setSaving(true);
    try {
      await onReview(index, next);
      setSelected(null);
    } catch (cause) {
      setError(failure(cause, "No se pudo guardar el acorde."));
    } finally {
      setSaving(false);
    }
  };

  if (!candidates.length)
    return <p className="practice-note">No hay acordes por revisar.</p>;

  return (
    <>
      <ul className="practice-list" aria-label="Acordes por revisar">
        {candidates.slice(0, limit).map(({ chord, index }) => (
          <li key={`${index}-${chord.start_ms}-${chord.end_ms}`}>
            <div className="practice-list-row">
              <span className="practice-timestamp">
                {clock(chord.start_ms, true)}–{clock(chord.end_ms, true)}
              </span>
              <strong>
                {chord.label === "N" ? "Sin confirmar" : chord.label}
              </strong>
              <button
                className="button small"
                type="button"
                disabled={busy}
                onClick={() => onAudition(index)}
              >
                Escuchar en bucle
              </button>
              <button
                className="text-button"
                type="button"
                disabled={busy || saving}
                onClick={() => {
                  setSelected(index);
                  setLabel(chord.label === "N" ? "" : chord.label);
                  setError("");
                }}
              >
                Corregir
              </button>
            </div>
            {selected === index && (
              <form
                className="practice-row"
                onSubmit={(event) => {
                  event.preventDefault();
                  void correct(index);
                }}
              >
                <label>
                  Acorde corregido
                  <input
                    type="text"
                    value={label}
                    onChange={(event) => setLabel(event.target.value)}
                    disabled={saving}
                  />
                </label>
                <button
                  className="button small"
                  type="submit"
                  disabled={!label.trim() || busy || saving}
                >
                  Guardar acorde
                </button>
                <button
                  className="text-button"
                  type="button"
                  disabled={saving}
                  onClick={() => setSelected(null)}
                >
                  Cancelar corrección
                </button>
                {error && (
                  <p className="field-error" role="alert">
                    {error}
                  </p>
                )}
              </form>
            )}
          </li>
        ))}
      </ul>
      {candidates.length > limit && (
        <button
          className="text-button"
          type="button"
          onClick={() => setLimit(limit + REVIEW_BATCH)}
        >
          Mostrar más
        </button>
      )}
    </>
  );
}

function SectionControls({
  settings,
  duration,
  captureTime,
  update,
  onSeek,
}: TimeProps & Pick<Props, "onSeek">) {
  const [draft, setDraft] = useState<{
    id: string | null;
    title: string;
    seconds: string;
  } | null>(null);
  const [error, setError] = useState("");
  const markers = settings.markers;

  const edit = (marker?: SongMarker) => {
    const start =
      marker?.start_ms ?? Math.min(captureTime(), Math.max(0, duration - 1));
    setDraft({
      id: marker?.id ?? null,
      title: marker?.title ?? "",
      seconds: String(start / 1000),
    });
    setError("");
  };

  const apply = () => {
    if (!draft) return;
    const title = draft.title.trim();
    const start_ms = Math.round(Number(draft.seconds) * 1000);
    if (
      !title ||
      [...title].length > MARKER_TITLE_LENGTH ||
      /\p{Cc}/u.test(title)
    ) {
      setError(`Introduce un título de 1 a ${MARKER_TITLE_LENGTH} caracteres.`);
      return;
    }
    if (
      !draft.seconds ||
      !Number.isFinite(start_ms) ||
      start_ms < 0 ||
      start_ms >= duration
    ) {
      setError("El inicio debe estar dentro de la canción.");
      return;
    }
    const id = draft.id ?? crypto.getRandomValues(new Uint32Array(4)).join("-");
    const edited = { id, title, start_ms };
    const next = draft.id
      ? markers.map((marker) => (marker.id === id ? edited : marker))
      : [...markers, edited];
    update({ markers: next.sort((a, b) => a.start_ms - b.start_ms) });
    setDraft(null);
  };

  return (
    <>
      {markers.length > 0 && (
        <ul className="practice-list" aria-label="Marcadores de secciones">
          {markers.map((marker) => (
            <li key={marker.id} className="practice-list-row">
              <button
                className="text-button practice-marker"
                type="button"
                onClick={() => onSeek(marker.start_ms)}
              >
                <span className="practice-timestamp">
                  {clock(marker.start_ms, true)}
                </span>{" "}
                {marker.title}
              </button>
              <button
                className="button small"
                type="button"
                aria-label={`Editar sección ${marker.title}`}
                onClick={() => edit(marker)}
              >
                Editar
              </button>
              <button
                className="text-button"
                type="button"
                aria-label={`Eliminar sección ${marker.title}`}
                onClick={() => {
                  update({
                    markers: markers.filter(({ id }) => id !== marker.id),
                  });
                  if (draft?.id === marker.id) setDraft(null);
                }}
              >
                Eliminar
              </button>
            </li>
          ))}
        </ul>
      )}
      {draft ? (
        <form
          className="practice-row"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            apply();
          }}
        >
          <label>
            Título de la sección
            <input
              type="text"
              value={draft.title}
              onChange={(event) =>
                setDraft({ ...draft, title: event.target.value })
              }
            />
          </label>
          <label>
            Inicio (s)
            <input
              type="number"
              min={0}
              max={Math.max(0, duration - 1) / 1000}
              step={0.001}
              value={draft.seconds}
              onChange={(event) =>
                setDraft({ ...draft, seconds: event.target.value })
              }
            />
          </label>
          <button className="button small" type="submit">
            {draft.id ? "Aplicar cambios" : "Añadir sección"}
          </button>
          <button
            className="text-button"
            type="button"
            onClick={() => setDraft(null)}
          >
            Cancelar
          </button>
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
        </form>
      ) : (
        <button
          className="button small"
          type="button"
          disabled={duration <= 0 || markers.length >= MAX_MARKERS}
          onClick={() => edit()}
        >
          Agregar sección aquí
        </button>
      )}
    </>
  );
}
