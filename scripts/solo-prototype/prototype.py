"""Local experimental solo detection -> guitar separation -> editable tablature.

Preparation is explicit and online (prepare.py); this command blocks network access.
It does not read or write the application's library or change its release.
"""
import argparse
import hashlib
import json
import logging
import os
from pathlib import Path
import socket
import subprocess
import time

from core import assign_frets, melody_notes, solo_regions, text_tab

ROOT = Path(__file__).resolve().parents[2]
LOCAL = ROOT / ".local/solo-prototype"


def offline():
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1", DO_NOT_TRACK="1")
    def blocked(*args, **kwargs):
        raise RuntimeError("Prototipo offline: conexión de red bloqueada")
    socket.socket.connect = blocked
    socket.socket.connect_ex = blocked
    socket.create_connection = blocked


def sha256(path):
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def run_process(args):
    return subprocess.run(args, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)


def decode(path, rate=24000, channels=1):
    import numpy as np
    path = Path(path).resolve(strict=True)
    if not path.is_file():
        raise ValueError("Se requiere un archivo local")
    metadata = json.loads(run_process(["ffprobe", "-v", "error", "-show_format", "-of", "json", str(path)]).stdout)
    duration = float(metadata["format"]["duration"])
    if not 0 < duration <= 600:
        raise ValueError("El prototipo admite hasta diez minutos de audio")
    data = run_process(["ffmpeg", "-nostdin", "-v", "error", "-i", str(path), "-vn", "-ac", str(channels),
                        "-ar", str(rate), "-f", "f32le", "pipe:1"]).stdout
    return np.frombuffer(data, dtype="<f4").reshape(-1, channels).copy()


class Engines:
    def __init__(self, threads=8, models=LOCAL / "models"):
        offline()
        import torch
        self.torch, self.models = torch, Path(models)
        torch.set_num_threads(max(1, min(threads, 16)))
        torch.manual_seed(0)
        manifest = json.loads((self.models.parent / "manifest.json").read_text(encoding="utf-8"))
        self.hashes = {}
        required = ["solo.safetensors", "mert-config.json", "guitar.safetensors", "basic-pitch.onnx"]
        for name in required:
            asset = next(a for a in manifest["assets"] if a["path"] == "models/" + name)
            actual = sha256(self.models / name)
            if actual != asset["sha256"]:
                raise ValueError(f"Modelo modificado: {name}")
            self.hashes[name] = actual
        self._detector = self._separator = self._transcriber = None

    def detector(self):
        if self._detector is None:
            from transformers import HubertConfig, HubertModel
            from safetensors.torch import load_file
            config = json.loads((self.models / "mert-config.json").read_text())
            if config["feature_extractor_cqt"] or config["deepnorm"] or not config["feat_proj_layer_norm"]:
                raise ValueError("La configuración MERT requiere otra arquitectura")
            # This MERT configuration is the standard HuBERT architecture. The complete
            # finetuned encoder is in the checkpoint; no base weights or remote code load.
            encoder = HubertModel(HubertConfig(**config)).eval()
            head = self.torch.nn.Linear(768, 2).eval()
            state = load_file(str(self.models / "solo.safetensors"))
            encoder.load_state_dict({k.removeprefix("mert."): v for k, v in state.items() if k.startswith("mert.")}, strict=True)
            head.load_state_dict({k.removeprefix("inst_cls_head."): v for k, v in state.items() if k.startswith("inst_cls_head.")}, strict=True)
            self._detector = (encoder, head)
        return self._detector

    def detect(self, audio, threshold=.5):
        import numpy as np
        torch = self.torch
        encoder, head = self.detector()
        window, hop, rate = 120000, 60000, 24000
        windows = []
        with torch.inference_mode():
            for start in range(0, len(audio), hop):
                end = min(len(audio), start + window)
                clip = audio[start:end, 0]
                rms = float(np.sqrt(np.mean(clip ** 2)))
                p = 0.0
                if rms > .0015:
                    # Match the source dataset: raw mono samples + 320 right-padding samples.
                    padded = np.pad(clip, (0, window - len(clip) + 320))
                    features = encoder(torch.from_numpy(padded)[None]).last_hidden_state.mean(dim=1)
                    p = float(head(features).softmax(dim=-1)[0, 1])
                windows.append({"start_ms": round(start / rate * 1000), "end_ms": round(end / rate * 1000),
                                "probability": round(p, 6), "rms": round(rms, 6)})
        duration = round(len(audio) / rate * 1000)
        return windows, solo_regions(windows, duration, threshold)

    def separate(self, audio):
        import numpy as np
        from demucs.apply import apply_model
        from demucs.hf import load_safetensors_model
        torch = self.torch
        if self._separator is None:
            self._separator = load_safetensors_model(self.models / "guitar.safetensors").eval()
            if "guitar" not in self._separator.sources:
                raise ValueError("El separador no incluye guitarra")
        waveform = torch.from_numpy(audio.T.copy())
        reference = waveform.mean(0)
        mean, std = reference.mean(), reference.std().clamp_min(1e-6)
        with torch.inference_mode():
            stems = apply_model(self._separator, ((waveform - mean) / std)[None], device="cpu",
                                shifts=0, split=True, overlap=.25, progress=False, num_workers=0)[0]
            guitar = stems[self._separator.sources.index("guitar")] * std + mean
        return guitar.T.numpy()

    def transcribe(self, path, offset_ms=0):
        # Suppress warnings about unused TF/CoreML backends; ONNX is explicitly selected.
        previous = logging.root.level
        logging.root.setLevel(logging.ERROR)
        try:
            from basic_pitch.inference import Model, predict
            if self._transcriber is None:
                self._transcriber = Model(self.models / "basic-pitch.onnx")
            _, _, events = predict(str(path), self._transcriber, onset_threshold=.5, frame_threshold=.3,
                                   minimum_note_length=60, minimum_frequency=82.4069, maximum_frequency=1174.66,
                                   multiple_pitch_bends=True)
        finally:
            logging.root.setLevel(previous)
        notes = []
        for start, end, pitch, amplitude, bends in events:
            notes.append({"start_ms": round(start * 1000) + offset_ms, "end_ms": round(end * 1000) + offset_ms,
                          "midi": int(pitch), "amplitude": float(amplitude),
                          "pitch_bend_bins": [int(x) for x in bends] if bends is not None else [],
                          "pitch_bend_step_ms": (end - start) * 1000 / (len(bends) - 1) if bends is not None and len(bends) > 1 else None,
                          "needs_review": True})
        return sorted(notes, key=lambda n: (n["start_ms"], n["midi"]))


def analyze(source, output, engines, guitar_only=False, ranges=None, detect_only=False, threshold=.5):
    import numpy as np
    import soundfile as sf
    import pretty_midi
    started = time.monotonic()
    source, output = Path(source).resolve(strict=True), Path(output).resolve()
    if output == source.parent:
        raise ValueError("Usa una carpeta de resultados independiente")
    output.mkdir(parents=True, exist_ok=True)
    audio = decode(source)
    duration = round(len(audio) / 24000 * 1000)
    print(f"Detectando solos: {source.name} ({duration / 1000:.1f}s)", flush=True)
    windows, detected = engines.detect(audio, threshold)
    detection_seconds = time.monotonic() - started
    regions = ranges if ranges is not None else detected
    for region in regions:
        if not 0 <= region["start_ms"] < region["end_ms"] <= duration:
            raise ValueError("Tramo fuera de la canción")
    sf.write(output / "source.wav", audio, 24000, subtype="PCM_16")
    raw_notes, raw_regions, separate_seconds, transcription_seconds = [], [], 0., 0.
    guitar_full = None
    if not detect_only and regions:
        stereo = decode(source, 44100, 2)
        guitar_full = np.zeros_like(stereo)
        for i, region in enumerate(regions):
            start_ms, end_ms = region["start_ms"], region["end_ms"]
            clip = stereo[round(start_ms * 44.1):round(end_ms * 44.1)]
            stage_start = time.monotonic()
            print(f"Transcribiendo tramo {i + 1}: {start_ms / 1000:.1f}-{end_ms / 1000:.1f}s", flush=True)
            guitar = clip if guitar_only else engines.separate(clip)
            separate_seconds += time.monotonic() - stage_start
            guitar_full[round(start_ms * 44.1):round(start_ms * 44.1) + len(guitar)] = guitar
            clip_path = output / f"region-{i + 1:02d}.wav"
            sf.write(clip_path, guitar, 44100, subtype="FLOAT")
            stage_start = time.monotonic()
            notes = engines.transcribe(clip_path, start_ms)
            for n in notes:
                n["end_ms"] = min(n["end_ms"], end_ms)
            raw_notes.extend(notes)
            raw_regions.append(assign_frets(melody_notes(notes)))
            transcription_seconds += time.monotonic() - stage_start
        sf.write(output / "guitar.wav", guitar_full, 44100, subtype="PCM_16")
    notes = [n for region in raw_regions for n in region]
    title = source.stem
    info_path = source.with_suffix(".info.json")
    if info_path.exists():
        info = json.loads(info_path.read_text(encoding="utf-8"))
        title = f'{info.get("artist") or info.get("channel", "")} · {info.get("track") or info.get("title", title)}'.strip(" ·")
    result = {"schema_version": 1, "experimental": True, "source": source.name, "source_sha256": sha256(source),
              "title": title,
              "duration_ms": duration, "offline": True, "model_sha256": engines.hashes,
              "pitch_bend_bins_per_semitone": 3,
              "parameters": {"threshold": threshold, "window_ms": 5000, "hop_ms": 2500,
                             "onset_threshold": .5, "frame_threshold": .3, "minimum_note_ms": 60,
                             "guitar_only": guitar_only, "tuning_midi_low_to_high": [40, 45, 50, 55, 59, 64], "max_fret": 22},
              "windows": windows, "detected_regions": detected, "transcribed_regions": regions if not detect_only else [],
              "range_source": "manual_validation" if ranges is not None else "automatic_detection",
              "raw_notes": raw_notes, "notes": notes,
              "audio": {"source": "source.wav", "guitar": "guitar.wav" if guitar_full is not None else None},
              "warnings": ["Prototipo: revisar notas y límites; score del detector sin calibrar.",
                           "Digitación cómoda estimada; no identifica la cuerda original.",
                           "Melodía reducida a una voz; curvas conservadas sin clasificar técnicas.",
                           "MIDI de revisión sin bends; pitch_bend_bins conserva las curvas originales en JSON."],
              "timing_seconds": {"detection": round(detection_seconds, 3), "separation": round(separate_seconds, 3),
                                 "transcription": round(transcription_seconds, 3), "total": round(time.monotonic() - started, 3)}}
    (output / "result.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    (output / "tablature.txt").write_text(text_tab(notes, source.stem), encoding="utf-8")
    midi = pretty_midi.PrettyMIDI()
    instrument = pretty_midi.Instrument(27)
    for note in notes:
        if note["end_ms"] > note["start_ms"]:
            instrument.notes.append(pretty_midi.Note(min(127, max(1, round(note["amplitude"] * 127))), note["midi"],
                                                    note["start_ms"] / 1000, note["end_ms"] / 1000))
    midi.instruments.append(instrument)
    midi.write(str(output / "tablature.mid"))
    template = Path(__file__).with_name("viewer.html").read_text(encoding="utf-8")
    (output / "index.html").write_text(template.replace("/*RESULT_JSON*/", json.dumps(result, ensure_ascii=False).replace("<", "\\u003c")), encoding="utf-8")
    print(f"Resultado: {output}; {len(detected)} candidatos, {len(notes)} notas", flush=True)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--guitar-only", action="store_true", help="Input is an isolated guitar recording")
    parser.add_argument("--range", nargs=2, type=float, metavar=("START_S", "END_S"), help="Manual validation range; detection still runs")
    parser.add_argument("--detect-only", action="store_true")
    parser.add_argument("--threshold", type=float, default=.5)
    parser.add_argument("--threads", type=int, default=8)
    args = parser.parse_args()
    if not 0 < args.threshold < 1:
        parser.error("Threshold must be between zero and one")
    ranges = [{"start_ms": round(args.range[0] * 1000), "end_ms": round(args.range[1] * 1000)}] if args.range else None
    analyze(args.input, args.output, Engines(args.threads), args.guitar_only, ranges, args.detect_only, args.threshold)


if __name__ == "__main__":
    main()
