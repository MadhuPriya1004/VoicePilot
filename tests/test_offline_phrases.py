import sys
from pathlib import Path
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from offline_phrases import clean_phrases, transcribe

def test_clean_aliases():
    assert clean_phrases(['  Scroll DOWN! ', 'scroll down', 'up', 'a', 3]) == ['scroll down','up']

def test_silence_short_circuits_without_vosk():
    result=transcribe(np.zeros(16000,dtype=np.float32))
    assert result['transcript']==''
    assert result['reason']=='Audio too quiet'

def test_invalid_audio_length():
    try: transcribe(np.zeros(100,dtype=np.float32))
    except ValueError: pass
    else: assert False, 'Expected an error for too-short audio'
