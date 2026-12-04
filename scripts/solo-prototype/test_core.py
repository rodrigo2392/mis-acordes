import unittest
from core import assign_frets, melody_notes, solo_regions, text_tab


class PrototypeContractTests(unittest.TestCase):
    def test_fingering_preserves_pitch_and_repeated_attacks(self):
        notes = [{"midi": p, "start_ms": i * 300, "end_ms": i * 300 + 250}
                 for i, p in enumerate([64, 64, 65, 67, 69, 72, 71])]
        result = assign_frets(notes)
        self.assertEqual(len(result), len(notes))
        tuning = [40, 45, 50, 55, 59, 64]
        for note in result:
            self.assertEqual(tuning[6 - note["string"]] + note["fret"], note["midi"])
        self.assertEqual([n["start_ms"] for n in result], [n["start_ms"] for n in notes])

    def test_out_of_range_is_explicit_instead_of_transposing(self):
        notes = assign_frets([{"midi": 30, "start_ms": 0, "end_ms": 500}])
        self.assertIsNone(notes[0]["string"])
        self.assertEqual(notes[0]["midi"], 30)

    def test_regions_keep_negative_gaps_and_absolute_clock(self):
        windows = [{"start_ms": t, "end_ms": t + 5000, "probability": p}
                   for t, p in [(0, .05), (5000, .9), (10000, .85), (15000, .05)]]
        regions = solo_regions(windows, 20000, hop_ms=5000)
        self.assertEqual([(r["start_ms"], r["end_ms"]) for r in regions], [(5000, 15000)])

    def test_no_detection_does_not_invent_a_solo(self):
        self.assertEqual(solo_regions([], 20000), [])
        self.assertEqual(solo_regions([{"start_ms": 0, "end_ms": 5000, "probability": .1}], 5000), [])

    def test_tab_has_six_strings_and_time_labels(self):
        notes = assign_frets([{"midi": 64, "start_ms": 1230, "end_ms": 1500}])
        tab = text_tab(notes)
        self.assertIn("1.23", tab)
        self.assertEqual(sum(line[:2] in ["e|", "B|", "G|", "D|", "A|", "E|"] for line in tab.splitlines()), 6)

    def test_melody_cut_trims_bend_curve_without_altering_raw_note(self):
        raw = [{"midi": 64, "amplitude": .8, "start_ms": 0, "end_ms": 1000, "pitch_bend_bins": list(range(10))},
               {"midi": 67, "amplitude": .8, "start_ms": 300, "end_ms": 500, "pitch_bend_bins": []}]
        melody = melody_notes(raw)
        self.assertEqual(melody[0]["end_ms"], 300)
        self.assertEqual(melody[0]["pitch_bend_bins"], [0, 1, 2])
        self.assertEqual(raw[0]["end_ms"], 1000)
        self.assertEqual(len(raw[0]["pitch_bend_bins"]), 10)


if __name__ == "__main__":
    unittest.main()
