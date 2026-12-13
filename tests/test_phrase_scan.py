import sys
import unittest
from pathlib import Path
import numpy as np
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'backend'))
from phrase_scan import make_windows, scan_recording, _consensus_candidates, Window
from model import VoicePilotPredictor

class PhraseScanTests(unittest.TestCase):
    def test_short_recording_kept(self):
        x = np.zeros(16000, dtype=np.float32)
        w = make_windows(x)
        self.assertGreaterEqual(len(w), 1)
        self.assertEqual(w[0].start, 0)
        self.assertEqual(w[0].mode, 'original recording')

    def test_later_word_not_discarded(self):
        x = np.zeros(3*16000, dtype=np.float32)
        x[2*16000:2*16000+3500] = 0.02
        w = make_windows(x)
        self.assertTrue(any(v.start >= 2.0 for v in w))
        self.assertTrue(any(np.max(np.abs(v.audio)) > .01 for v in w if v.start >= 2.0))

    def test_conflicting_direction_predictions_are_rejected(self):
        labels = ['yes','no','up','down','stop','go','unknown','silence']
        x = np.zeros(16000, dtype=np.float32)
        x[4500:9000] = 0.2
        windows = [Window(0, 1.0, 'test', x.copy()) for _ in range(4)]
        probs = []
        for idx in [2,3,2,3]:
            p = np.full(8, .002, dtype=np.float32)
            p[idx] = .986
            probs.append(p)
        found, eligible = _consensus_candidates(x, windows, probs, labels, .8, 16000)
        self.assertGreater(eligible, 0)
        self.assertEqual(len(found), 1)
        self.assertFalse(found[0]['accepted'])

    def test_one_lucky_wrong_crop_does_not_win(self):
        labels = ['yes','no','up','down','stop','go','unknown','silence']
        x = np.zeros(16000, dtype=np.float32)
        x[4500:9000] = 0.2
        windows = [Window(0, 1.0, 'test', x.copy()) for _ in range(5)]
        probs = []
        for idx in [3,3,3,3,2]:
            p = np.full(8, .001, dtype=np.float32)
            p[idx] = .993
            probs.append(p)
        found, _ = _consensus_candidates(x, windows, probs, labels, .75, 16000)
        self.assertEqual(found[0]['command'], 'down')
        self.assertFalse(found[0]['command'] == 'up')

    def test_silence_does_not_propose_action(self):
        predictor = VoicePilotPredictor(ROOT/'backend'/'voicepilot_temporal_noise_best.pt')
        result = scan_recording(np.zeros(2*16000, dtype=np.float32), predictor)
        self.assertFalse(result['accepted'])
        self.assertEqual(result['scan']['possible_commands'], [])

if __name__=='__main__':
    unittest.main()
