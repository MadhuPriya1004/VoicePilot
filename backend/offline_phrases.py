"""Optional offline spoken-phrase recognizer using the separately downloaded Vosk model.

This is NOT a new class in the user's TemporalCNN. Only transcribes short spoken
utterances; the Chrome extension interprets recognized text using an explicit
allowlist of user-configured aliases. No internet inference and no saved audio.
"""
import json
import os
import re
from pathlib import Path
from threading import Lock
import numpy as np

ROOT = Path(__file__).resolve().parent
MODEL_DIR = Path(os.environ.get('VOICEPILOT_VOSK_MODEL',
                                ROOT/'vosk-model-small-en-us-0.15'))
_MODEL = None
_MODEL_LOCK = Lock()

DEFAULT_GRAMMAR = [
    'hello', 'hi', 'hi voicepilot', 'hi up', 'hi down', 'hi stop', 'hello scroll down', 'hello scroll up', 'activate', 'hello voicepilot', 'activate voicepilot',
    'hey voicepilot', 'up', 'down', 'scroll up', 'scroll down',
    'move up', 'move down', 'go up', 'go down', 'page up', 'page down', 'go', 'stop', 'play', 'pause',
    'play video', 'pause video', 'next tab', 'previous tab', 'next slide', 'previous slide', 'slide up', 'slide down', 'go to sleep', 'voicepilot sleep',
    'switch tab', 'go back', 'next browser tab', 'previous browser tab', 'yes', 'no',
    'open google', 'google search', 'open calendar', 'my calendar',
    'weather today', 'check weather', 'open calculator', 'calculator',
    'what is two plus three', 'what is five plus five', 'what is my name', 'my name is priya', 'my name is madhu priya', '[unk]'
]

def model_installed():
    # Vosk needs its entire extracted model directory, not merely a ZIP.
    return (MODEL_DIR/'am').is_dir() and (MODEL_DIR/'conf').is_dir()

def load_model():
    global _MODEL
    if _MODEL is not None:
        return _MODEL
    if not model_installed():
        raise RuntimeError('Offline phrase model not installed. Run INSTALL_OFFLINE_PHRASES_WINDOWS.bat first.')
    with _MODEL_LOCK:
        if _MODEL is None:
            try:
                from vosk import Model, SetLogLevel
                SetLogLevel(-1)
            except ImportError as exc:
                raise RuntimeError('Vosk is not installed; run INSTALL_OFFLINE_PHRASES_WINDOWS.bat') from exc
            _MODEL = Model(str(MODEL_DIR))
    return _MODEL

def clean_phrases(extra):
    if not isinstance(extra, list):
        return []
    out=[]
    for phrase in extra[:50]:
        if not isinstance(phrase,str): continue
        p = re.sub(r'[^a-z ]', '', phrase.lower())
        p = ' '.join(p.split())
        if 2 <= len(p) <= 38 and p not in out and p!='unk': out.append(p)
    return out

def transcribe(samples, extra_phrases=None, free_form=False):
    pcm = np.asarray(samples, dtype=np.float32)
    if pcm.ndim != 1 or not 4000 <= len(pcm) <= 80000 or not np.isfinite(pcm).all():
        raise ValueError('Send 0.25 to 5 seconds of finite, 16kHz mono audio')
    rms = float(np.sqrt(np.mean(pcm * pcm)))
    if rms < 0.003:
        return {'transcript':'','reason':'Audio too quiet', 'engine':'Vosk offline'}
    from vosk import KaldiRecognizer
    extras=clean_phrases(extra_phrases)
    # Include common inline wake + command combinations for short utterances.
    starts=['hello','hi','activate','hey voicepilot']
    ends=['up','down','stop','go','scroll up','scroll down','play','pause',
          'next tab','previous tab','next slide','previous slide','go to sleep','open google','open calendar','weather today']
    combined=[start+' '+end for start in starts for end in ends]
    vocab=list(dict.fromkeys(DEFAULT_GRAMMAR+extras+combined))
    # [unk] permits sounds not in the grammar to be treated as unrecognized.
    if '[unk]' not in vocab:vocab.append('[unk]')
    # Free-form mode can hear longer queries, but is less predictable than grammar mode.
    recognizer=(KaldiRecognizer(load_model(), 16000) if free_form
                else KaldiRecognizer(load_model(), 16000, json.dumps(vocab)))
    audio=(np.clip(pcm,-1.0,1.0)*32767).astype('<i2').tobytes()
    recognizer.AcceptWaveform(audio)
    response=json.loads(recognizer.FinalResult())
    transcript=' '.join(str(response.get('text','')).lower().split())
    if transcript=='unk': transcript=''
    # A second unconstrained pass supports simple free-form local memory
    # such as "my name is Priya". It is advisory; never dispatch arbitrary text.
    free_transcript=''
    try:
        free_rec=KaldiRecognizer(load_model(),16000)
        free_rec.AcceptWaveform(audio)
        free_transcript=' '.join(json.loads(free_rec.FinalResult()).get('text','').lower().split())
    except Exception:
        free_transcript=''
    return {'transcript':transcript, 'free_transcript':free_transcript,'engine':'Vosk offline (free text)' if free_form else 'Vosk offline (commands)',
            'reason':'Speech transcribed' if transcript else 'No supported phrase recognised'}
