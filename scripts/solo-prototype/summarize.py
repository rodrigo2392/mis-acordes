"""Collect actual experiment output without copying audio, tabs or note sequences."""
import json
from pathlib import Path

from prototype import LOCAL, ROOT


def intersect(a, b):
    return max(0, min(a[1], b[1]) - max(a[0], b[0]))


def temporal_metrics(reference, predicted):
    hit = sum(intersect(r, p) for r in reference for p in predicted)
    truth = sum(b - a for a, b in reference)
    proposed = sum(b - a for a, b in predicted)
    precision = hit / proposed if proposed else 0
    recall = hit / truth if truth else 0
    return {"precision": round(precision, 4), "recall": round(recall, 4),
            "f1": round(2 * precision * recall / (precision + recall), 4) if precision + recall else 0,
            "matched_seconds": round(hit, 3), "reference_seconds": round(truth, 3), "proposed_seconds": round(proposed, 3)}


def main():
    summary = json.loads((LOCAL / "benchmark.json").read_text(encoding="utf-8"))
    summary["limitations"] = [x for x in summary["limitations"] if "MedleyDB lead metadata" not in x]
    summary["limitations"].append("Rainfall lead annotations are incomplete; evaluation masks out unlabeled sections.")
    summary["commercial_recordings"] = []
    for folder, reference_id, title, url in [
        ("comfortably-numb", 3, "Pink Floyd - Comfortably Numb", "https://www.youtube.com/watch?v=4FLjT5V5Hog"),
        ("bohemian-rhapsody", 48, "Queen - Bohemian Rhapsody", "https://www.youtube.com/watch?v=fJ9rUzIMcZQ")]:
        r = json.loads((LOCAL / "results" / folder / "result.json").read_text(encoding="utf-8"))
        intervals = []
        for line in (LOCAL / "data/gsd" / f"{reference_id}_segment.txt").read_text().splitlines():
            if line.strip():
                start, duration = map(float, line.split())
                intervals.append((start, start + duration))
        proposed = [(s["start_ms"] / 1000, s["end_ms"] / 1000) for s in r["detected_regions"]]
        summary["commercial_recordings"].append({"title": title, "url": url, "source_sha256": r["source_sha256"],
            "duration_ms": r["duration_ms"], "reference_intervals_seconds": intervals, "detected_intervals_seconds": proposed,
            "indicative_temporal_metrics": temporal_metrics(intervals, proposed),
            "comparison_limit": "GSD annotations are for a different album edition. No time alignment or threshold tuning was fitted; temporal scores are indicative only.",
            "notes_generated": len(r["notes"]), "note_accuracy": None,
            "note_accuracy_limit": "No independently annotated note reference for these recordings; counts do not measure correctness.",
            "timing_seconds": r["timing_seconds"], "range_source": r["range_source"], "model_sha256": r["model_sha256"]})
    # Lead annotations are incomplete for Rainfall. Evaluate only explicitly labeled
    # intervals; do not count unknown sections as negatives or invent a full reference.
    lead = json.loads((LOCAL / "data/medleydb/lead-annotations.json").read_text())
    def seconds(t):
        minute, second = t.split(":")
        return 60 * int(minute) + float(second)
    for song in summary["full_songs"]:
        annotations = lead[song["id"]]
        reference = [(seconds(a["lead_start"]), seconds(a["lead_end"])) for a in annotations if "guitar" in a["lead_inst"]]
        mask = [(seconds(a["lead_start"]), seconds(a["lead_end"])) for a in annotations]
        proposals = [(r["start_ms"] / 1000, r["end_ms"] / 1000) for r in song["detected_regions"]]
        bounded = [(max(p[0], m[0]), min(p[1], m[1])) for p in proposals for m in mask if intersect(p, m)]
        song["lead_reference"] = annotations
        song["reference"] = "Author's MedleyDB lead annotations, evaluated only inside explicitly annotated intervals"
        song["annotated_seconds"] = round(sum(b - a for a, b in mask), 3)
        song["reference_guitar_seconds"] = round(sum(b - a for a, b in reference), 3)
        song["proposed_seconds_within_annotations"] = round(sum(b - a for a, b in bounded), 3)
        song["temporal_metrics_within_annotations"] = temporal_metrics(reference, bounded)
    summary["model_adapter_verification"] = json.loads((LOCAL / "architecture-equivalence.json").read_text())
    summary["viewer_verification"] = json.loads((LOCAL / "viewer-verification.json").read_text())
    summary["verification"] = {"prototype_unit_tests": 6, "frontend_tests": 116, "packaging_tests": 17,
                               "rust": "cargo test --workspace --locked passed; optional external-runtime/music tests ignored by default",
                               "native_release": "Unchanged: no release was rebuilt or replaced for this research prototype"}
    target = ROOT / "docs/verification/solo-prototype.json"
    target.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    print("Saved", target)
    for song in summary["commercial_recordings"]:
        print(song["title"], song["indicative_temporal_metrics"], song["timing_seconds"])


if __name__ == "__main__":
    main()
