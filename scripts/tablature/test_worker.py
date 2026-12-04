import unittest
from worker import clip_regions


class AudioBoundaryRegression(unittest.TestCase):
    def test_rounded_resampling_end_cannot_exceed_stored_audio_clock(self):
        original = [{"start_ms": 0, "end_ms": 32001, "score": .9},
                    {"start_ms": 32000, "end_ms": 32001, "score": .8}]
        clipped = clip_regions(original, 32000)
        self.assertEqual(clipped, [{"start_ms": 0, "end_ms": 32000, "score": .9}])
        self.assertEqual(original[0]["end_ms"], 32001)


if __name__ == "__main__":
    unittest.main()
