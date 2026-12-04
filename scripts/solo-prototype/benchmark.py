"""Reproducible small benchmark on real recordings, not synthetic audio.

GuitarSet: fixed six microphone performances, JAMS note reference.
MedleyDB: two full songs with metadata for possible false positives.
No training or threshold tuning is performed. This is not a held-out model benchmark:
Basic Pitch was trained using GuitarSet, so results only diagnose this pipeline.
"""
import argparse
import json
from pathlib import Path
import time
import zipfile

from prototype import Engines, LOCAL, analyze


def reference_notes(name):
    with zipfile.ZipFile(LOCAL / "data/annotation.zip") as archive:
        jams = json.loads(archive.read(name.replace("_mic.wav", ".jams")))
    notes = []
    for annotation in jams["annotations"]:
        if annotation["namespace"] != "note_midi":
            continue
        string = 6 - int(annotation["annotation_metadata"]["data_source"])
        for point in annotation["data"]:
            if point["duration"] > 0:
                notes.append({"start_ms": point["time"] * 1000, "end_ms": (point["time"] + point["duration"]) * 1000,
                              "midi": float(point["value"]), "string": string})
    return sorted(notes, key=lambda n: n["start_ms"])


def note_metrics(reference, estimated):
    import numpy as np
    import mir_eval
    def arrays(notes):
        return (np.asarray([[n["start_ms"] / 1000, n["end_ms"] / 1000] for n in notes]).reshape(-1, 2),
                np.asarray([440 * 2 ** ((n["midi"] - 69) / 12) for n in notes]))
    ri, rp = arrays(reference)
    ei, ep = arrays(estimated)
    if not len(estimated):
        return {"precision": 0., "recall": 0., "f1_onset_pitch": 0., "f1_with_offsets": 0., "reference_count": len(reference), "estimated_count": 0}
    precision, recall, f1, _ = mir_eval.transcription.precision_recall_f1_overlap(ri, rp, ei, ep, offset_ratio=None)
    _, _, f1_offset, _ = mir_eval.transcription.precision_recall_f1_overlap(ri, rp, ei, ep)
    matched = mir_eval.transcription.match_notes(ri, rp, ei, ep, offset_ratio=None)
    string_matches = [reference[r]["string"] == estimated[e].get("string") for r, e in matched]
    return {"precision": round(precision, 4), "recall": round(recall, 4), "f1_onset_pitch": round(f1, 4),
            "f1_with_offsets": round(f1_offset, 4), "reference_count": len(reference), "estimated_count": len(estimated),
            "string_agreement_among_matched_notes": round(sum(string_matches) / len(string_matches), 4) if string_matches and "string" in estimated[0] else None}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reuse", action="store_true", help="Reuse results with matching source, models, parameters and manual range")
    args = parser.parse_args()
    engines = Engines()
    summary = {"experimental": True, "date": "2026-12-02", "threshold_fixed_before_evaluation": .5,
               "note_tolerance": {"onset_ms": 50, "pitch_cents": 50, "offset_ratio": .2, "offset_min_ms": 50},
               "limitations": ["Six performances and two full songs are a small diagnostic sample, not a population accuracy estimate.",
                              "Basic Pitch trained using GuitarSet: note evaluation is not held out.",
                              "Isolated GuitarSet solo/comp is a domain stress test, not annotated electric-solo boundaries within a mix.",
                              "MedleyDB lead metadata is song-level; candidate intervals still require listening review."],
               "guitarset": [], "full_songs": []}
    for source in sorted((LOCAL / "data/guitarset").glob("*_mic.wav")):
        name = source.name.replace("_mic.wav", "")
        out = LOCAL / "results" / name
        import soundfile as sf
        duration = sf.info(source).duration
        path = out / "result.json"
        if args.reuse and path.exists():
            result = json.loads(path.read_text(encoding="utf-8"))
            from prototype import sha256
            if result["source_sha256"] != sha256(source) or result["model_sha256"] != engines.hashes:
                raise ValueError("Stale cached result")
            expected = {"threshold": .5, "window_ms": 5000, "hop_ms": 2500, "onset_threshold": .5,
                        "frame_threshold": .3, "minimum_note_ms": 60, "guitar_only": True,
                        "tuning_midi_low_to_high": [40, 45, 50, 55, 59, 64], "max_fret": 22}
            if result["parameters"] != expected or result["range_source"] != "manual_validation" or result["transcribed_regions"] != [{"start_ms": 0, "end_ms": round(duration * 1000)}]:
                raise ValueError("Cached result has different analysis settings")
        else:
            result = analyze(source, out, engines, guitar_only=True,
                             ranges=[{"start_ms": 0, "end_ms": round(duration * 1000)}])
        reference = reference_notes(source.name)
        coverage = sum(r["end_ms"] - r["start_ms"] for r in result["detected_regions"]) / result["duration_ms"]
        entry = {"id": name, "sha256": result["source_sha256"], "kind": "solo" if "_solo" in name else "comp",
                 "duration_seconds": duration, "detector_candidate_coverage": round(coverage, 4),
                 "raw_note_metrics": note_metrics(reference, result["raw_notes"]),
                 "tablature_note_metrics": note_metrics(reference, result["notes"]),
                 "timing_seconds": result["timing_seconds"], "result": str(out.relative_to(LOCAL) / "result.json")}
        summary["guitarset"].append(entry)
        print(json.dumps(entry, ensure_ascii=False), flush=True)
        (LOCAL / "benchmark.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    for source in sorted((LOCAL / "data/medleydb").glob("*_MIX.wav")):
        out = LOCAL / "results" / source.stem.removesuffix("_MIX")
        result = analyze(source, out, engines, detect_only=True)
        entry = {"id": source.stem.removesuffix("_MIX"), "sha256": result["source_sha256"], "duration_ms": result["duration_ms"],
                 "detected_regions": result["detected_regions"], "timing_seconds": result["timing_seconds"],
                 "reference": "MedleyDB sample metadata: melody attributed to vocals (Rainfall) or flute/violin (ScotchMorris); song-level, not frame ground truth"}
        summary["full_songs"].append(entry)
        (LOCAL / "benchmark.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print("Benchmark saved:", LOCAL / "benchmark.json", flush=True)


if __name__ == "__main__":
    main()
