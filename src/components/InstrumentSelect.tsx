import type { Instrument } from "../lib/instrument";

export function InstrumentSelect({
  instrument,
  onChange,
}: {
  instrument: Instrument;
  onChange: (instrument: Instrument) => void;
}) {
  return (
    <select
      className="instrument-select"
      aria-label="Instrumento"
      value={instrument}
      onChange={(event) =>
        onChange(event.target.value === "piano" ? "piano" : "guitar")
      }
    >
      <option value="guitar">Guitarra</option>
      <option value="piano">Piano</option>
    </select>
  );
}
