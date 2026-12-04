"""Offline worker for the integrated experimental tablature job.

Called only by Rust with an owned working directory and a local PCM WAV.
No package installation, downloading or application-library mutation happens here.
"""
import argparse
import hashlib
import json
from pathlib import Path
import sys
import time


def clip_regions(regions, duration):
    return [{**r, "end_ms": min(r["end_ms"], duration)} for r in regions
            if 0 <= r["start_ms"] < min(r["end_ms"], duration)]


def execute(args):
    root = Path(__file__).resolve().parent
    sys.path.insert(0, str(root / "engine"))
    from prototype import Engines, offline
    from core import melody_notes, assign_frets
    offline()
    import numpy as np
    import soundfile as sf
    import librosa

    source = args.input.resolve(strict=True)
    output = args.output.resolve(strict=True)
    info = sf.info(source)
    if info.format != "WAV" or info.samplerate != 44100 or info.channels != 2 or not 0 < info.duration <= 600:
        raise ValueError("Se requiere audio local WAV estéreo a 44100 Hz, de hasta diez minutos")
    stereo, rate = sf.read(source, dtype="float32", always_2d=True)
    if not np.isfinite(stereo).all():
        raise ValueError("El audio contiene muestras inválidas")
    engines = Engines(args.threads, root / "models")
    mono = librosa.resample(stereo.mean(axis=1), orig_sr=rate, target_sr=24000)[:, None]
    duration = args.duration_ms
    if not 0 < duration <= 600000 or abs(duration - len(stereo) / rate * 1000) > 2:
        raise ValueError("La duración no corresponde al audio local")
    started = time.monotonic()
    if args.start is not None:
        if args.end is None or not 0 <= args.start < args.end <= duration:
            raise ValueError("El tramo está fuera de la canción")
        windows = []
        regions = [{"start_ms": args.start, "end_ms": args.end, "score": 0.0}]
        range_source = "manual_range"
    else:
        windows, regions = engines.detect(mono)
        regions = clip_regions(regions, duration)
        range_source = "automatic_detection"
    if len(regions) > 256:
        raise ValueError("Se detectaron demasiados tramos")
    guitar_full = np.zeros_like(stereo) if regions else None
    notes, raw = [], []
    for i, region in enumerate(regions):
        region["id"] = f"solo-{i + 1}"
        begin, end = region["start_ms"], region["end_ms"]
        clip = stereo[round(begin * rate / 1000):round(end * rate / 1000)]
        guitar = engines.separate(clip)
        guitar_full[round(begin * rate / 1000):round(begin * rate / 1000) + len(guitar)] = guitar
        path = output / f"part-{i}.wav"
        sf.write(path, guitar, rate, subtype="FLOAT")
        events = engines.transcribe(path, begin)
        events = [n for n in events if begin <= n["start_ms"] < min(n["end_ms"], end)]
        for n in events:
            n["end_ms"] = min(n["end_ms"], end)
        raw.extend(events)
        notes.extend(assign_frets(melody_notes(events)))
        path.unlink()
    for i, note in enumerate(notes):
        note["id"] = f"note-{i + 1}"
    if guitar_full is not None:
        sf.write(output / "guitar.wav", guitar_full, rate, subtype="PCM_16")
    with source.open("rb") as f:
        source_hash = hashlib.file_digest(f, "sha256").hexdigest()
    report = {"original": {"regions": regions, "notes": notes}, "source_sha256": source_hash,
              "metadata": {"engine": "tablature-cpu-v1", "experimental": True, "offline": True,
                           "raw_notes": raw, "windows": windows, "range_source": range_source,
                           "duration_ms": duration, "model_sha256": engines.hashes,
                           "pitch_bend_bins_per_semitone": 3, "elapsed_seconds": time.monotonic() - started}}
    (output / "result.json").write_text(json.dumps(report, ensure_ascii=False, allow_nan=False), encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--threads", type=int, default=8)
    parser.add_argument("--duration-ms", type=int, required=True)
    parser.add_argument("--start", type=int)
    parser.add_argument("--end", type=int)
    execute(parser.parse_args())
