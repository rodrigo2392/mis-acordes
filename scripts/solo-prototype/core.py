"""Small deterministic helpers for the experimental monophonic tablature.

String 1 is high E. Pitch is never changed to fit the fretboard.
This estimates a playable position, not the performer's original fingering.
"""
import math

TUNING = (40, 45, 50, 55, 59, 64)


def positions(midi, tuning=TUNING, max_fret=22):
    return [(6 - i, midi - base) for i, base in enumerate(tuning)
            if 0 <= midi - base <= max_fret]


def assign_frets(notes, tuning=TUNING, max_fret=22):
    result = [dict(note) for note in notes]
    runs, run = [], []
    for i, note in enumerate(result):
        candidates = positions(note["midi"], tuning, max_fret)
        if not candidates:
            note.update(string=None, fret=None, fingering_estimated=True)
            if run:
                runs.append(run)
                run = []
        else:
            if run and note["start_ms"] - result[run[-1][0]]["end_ms"] > 2000:
                runs.append(run)
                run = []
            run.append((i, candidates))
    if run:
        runs.append(run)
    for run in runs:
        costs = {p: .04 * p[1] for p in run[0][1]}
        back = []
        for _, candidates in run[1:]:
            next_costs, parents = {}, {}
            for p in candidates:
                def cost(q):
                    # Penalize hand shifts and string jumps; open strings remain valid.
                    shift = abs(max(1, p[1]) - max(1, q[1]))
                    return costs[q] + .8 * shift + .65 * abs(p[0] - q[0]) + .025 * p[1]
                parent = min(costs, key=cost)
                next_costs[p], parents[p] = cost(parent), parent
            costs = next_costs
            back.append(parents)
        chosen = [min(costs, key=costs.get)]
        for parents in reversed(back):
            chosen.append(parents[chosen[-1]])
        for (i, _), (string, fret) in zip(run, reversed(chosen)):
            result[i].update(string=string, fret=fret, fingering_estimated=True)
    return result


def solo_regions(windows, duration_ms, threshold=.5, hop_ms=2500):
    """Average overlapping window evidence; no region when confidence is low.

    Boundaries have hop/window uncertainty and must be presented as candidates.
    """
    cells = []
    for start in range(0, duration_ms, hop_ms):
        end = min(duration_ms, start + hop_ms)
        values = [(w["probability"], max(0, min(end, w["end_ms"]) - max(start, w["start_ms"])))
                  for w in windows]
        total = sum(weight for _, weight in values)
        p = sum(p * weight for p, weight in values) / total if total else 0
        cells.append((start, end, p))
    regions = []
    for start, end, p in cells:
        if p < threshold:
            continue
        if regions and regions[-1]["end_ms"] == start:
            regions[-1]["end_ms"] = end
            regions[-1]["probabilities"].append(p)
        else:
            regions.append({"start_ms": start, "end_ms": end, "probabilities": [p]})
    for region in regions:
        region["score"] = sum(region.pop("probabilities")) / ((region["end_ms"] - region["start_ms"] + hop_ms - 1) // hop_ms)
        region["boundary_uncertainty_ms"] = 5000
    return regions


def melody_notes(notes):
    """Conservative single-line reduction; raw polyphonic events are retained separately.

    Group near-simultaneous attacks and choose the strongest upper-register event.
    This is an explicit heuristic and is evaluated separately from raw note extraction.
    """
    groups = []
    for note in sorted(notes, key=lambda n: (n["start_ms"], n["midi"])):
        if not groups or note["start_ms"] - groups[-1][0]["start_ms"] > 45:
            groups.append([note])
        else:
            groups[-1].append(note)
    selected = []
    for group in groups:
        best = max(group, key=lambda n: n["amplitude"] + .008 * (n["midi"] - 40))
        if selected and best["start_ms"] < selected[-1]["end_ms"]:
            if best["start_ms"] - selected[-1]["start_ms"] < 45:
                continue
            previous = selected[-1]
            bends = previous.get("pitch_bend_bins", [])
            if len(bends) > 1:
                step = previous.get("pitch_bend_step_ms") or (previous["end_ms"] - previous["start_ms"]) / (len(bends) - 1)
                previous["pitch_bend_step_ms"] = step
                count = 1 + math.floor((best["start_ms"] - previous["start_ms"]) / step)
                previous["pitch_bend_bins"] = bends[:count]
            previous["end_ms"] = best["start_ms"]
        selected.append(dict(best))
    return selected


def text_tab(notes, title="Tablatura experimental"):
    lines = [title, "Afinación E A D G B e; tiempos en segundos, sin cuantizar compases.",
             "Digitación estimada. Consultar JSON para duraciones y curvas de altura.", ""]
    for start in range(0, len(notes), 12):
        group = notes[start:start + 12]
        width = max(7, max((len(f'{n["start_ms"] / 1000:.2f}') + 2 for n in group), default=7))
        lines.append("t " + "".join(f'{n["start_ms"] / 1000:.2f}'.center(width) for n in group))
        for string, name in enumerate(["e", "B", "G", "D", "A", "E"], 1):
            lines.append(name + "|" + "".join((str(n["fret"]) if n.get("string") == string else "").center(width, "-") for n in group) + "|")
        lines.append("")
    if any(n.get("string") is None for n in notes):
        lines.append("Hay notas fuera del rango del mástil; permanecen en JSON/MIDI.")
    return "\n".join(lines)
