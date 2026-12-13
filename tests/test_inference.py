"""Run from project root: python -m unittest discover -s tests -v"""
import sys
import unittest
from pathlib import Path
import numpy as np
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'backend'))
from model import VoicePilotPredictor

class VoicePilotTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.predictor = VoicePilotPredictor(ROOT/'backend'/'voicepilot_temporal_noise_best.pt')

    def test_checkpoint_and_output(self):
        self.assertEqual(len(self.predictor.labels), 8)
        out = self.predictor.predict(np.zeros(16000, dtype=np.float32))
        self.assertEqual(len(out['probabilities']), 8)
        self.assertAlmostEqual(sum(out['probabilities'].values()), 1.0, places=4)
        self.assertTrue(0 <= out['confidence'] <= 1)

    def test_reject_invalid(self):
        with self.assertRaises(ValueError):
            self.predictor.preprocess(np.array([float('nan')], dtype=np.float32))

    def test_model_shape(self):
        import torch
        with torch.inference_mode():
            logits = self.predictor.net(torch.zeros(1,1,40,98))
        self.assertEqual(tuple(logits.shape),(1,8))

if __name__ == '__main__': unittest.main()
