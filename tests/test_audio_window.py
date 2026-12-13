import sys
import unittest
from pathlib import Path
import numpy as np
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'backend'))
from audio_window import choose_speech_window

class AutoTrimTests(unittest.TestCase):
    def test_short_audio_unchanged(self):
        x=np.zeros(16000,dtype=np.float32)
        out,meta=choose_speech_window(x)
        self.assertTrue(np.array_equal(out,x))
        self.assertEqual(meta['window_start_s'],0.0)
    def test_late_speech_cropped(self):
        x=np.zeros(3*16000,dtype=np.float32)
        t=np.arange(0,0.35,1/16000)
        x[16000:16000+len(t)]=0.4*np.sin(2*np.pi*210*t)
        out,meta=choose_speech_window(x)
        self.assertEqual(len(out),16000)
        self.assertGreater(meta['window_start_s'],0.5)
        self.assertLess(meta['window_start_s'],1.0)
        self.assertGreater(np.max(abs(out)),0.3)
    def test_long_silence_not_crash(self):
        x=np.zeros(3*16000,dtype=np.float32)
        out,meta=choose_speech_window(x)
        self.assertEqual(len(out),16000)
        self.assertEqual(meta['window_start_s'],0)

if __name__=='__main__': unittest.main()
