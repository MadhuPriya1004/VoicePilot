"""Choose a single one-second window from an uploaded WAV for research demos.

Energy-based onset detection is a simple heuristic, not a general-purpose VAD.
Short clips and extension JSON streams retain their original alignment.
"""
import numpy as np


def choose_speech_window(samples, rate=16000, seconds=1.0):
    """Return (one-second PCM, diagnostic metadata).

    For files longer than ~1.1 s, find the earliest sustained high-energy section,
    with a 200 ms lead-in. This avoids classifying a recording's leading silence.
    The final segment is exactly one second; remainder is discarded.
    """
    audio = np.asarray(samples, dtype=np.float32)
    if audio.ndim != 1 or len(audio) == 0 or not np.isfinite(audio).all():
        raise ValueError('Expected valid mono PCM audio')
    n = int(rate*seconds)
    duration = len(audio) / rate
    if len(audio) <= int(rate*1.10):
        return audio, {'alignment': 'original (short clip)',
                       'window_start_s': 0.0,
                       'window_end_s': round(min(duration, seconds), 3)}

    hop = max(1, round(rate*0.01))
    win = max(hop, round(rate*0.02))
    rms = np.array([np.sqrt(np.mean(audio[i:i+win]**2))
                    for i in range(0, len(audio)-win+1, hop)])
    if not len(rms):
        return audio[:n], {'alignment':'original (no frames)',
                           'window_start_s':0.0,'window_end_s':1.0}
    peak = float(rms.max())
    # Relative threshold adapts to quieter/louder voices; floor protects against hiss.
    floor = float(np.quantile(rms, 0.15))
    limit = max(0.002, peak*0.20, floor*4.0)
    above = rms >= limit
    # Require at least 2 of 3 consecutive 10 ms frames above threshold.
    activity = np.convolve(above.astype(np.int32), np.ones(3, np.int32), mode='valid') >= 2
    candidates = np.flatnonzero(activity)
    if len(candidates) == 0 or peak < 0.0025:
        start = 0
        alignment = 'original (no clear speech found)'
        speech_start = None
    else:
        speech_start = float(candidates[0]*hop/rate)
        start = max(0, int(round((speech_start-0.20)*rate)))
        start = min(start, max(0,len(audio)-n))
        alignment = 'energy-onset crop (experimental)'
    return audio[start:start+n], {'alignment': alignment,
                                  'window_start_s': round(start/rate,3),
                                  'window_end_s': round(min(duration, start/rate+seconds),3),
                                  'estimated_speech_start_s': round(speech_start,3) if speech_start is not None else None}
