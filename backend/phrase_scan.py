"""Experimental command search in longer recordings.

The saved model was trained on isolated 1-second words, not sentences.
For file uploads and recorded clips, this module examines overlapping 1-second
windows and simple energy-isolated fragments, returning *suggestions* for human
inspection. It must NOT be used to trigger automatic browser actions.
The live extension's existing 1-second JSON inference remains unchanged.
"""
from dataclasses import dataclass
from time import perf_counter
import numpy as np
try:
    from .audio_window import choose_speech_window
    from .model import COMMANDS
except ImportError:
    from audio_window import choose_speech_window
    from model import COMMANDS


@dataclass
class Window:
    start: float
    end: float
    mode: str
    audio: np.ndarray


def _regions(audio, rate):
    """Find approximate voiced islands separated by quiet gaps; not production VAD."""
    hop = int(rate * 0.01)
    win = int(rate * 0.02)
    rms = np.array([np.sqrt(np.mean(audio[i:i + win] ** 2))
                    for i in range(0, len(audio) - win + 1, hop)], dtype=np.float32)
    if not len(rms) or float(rms.max()) < 0.004:
        return []
    threshold = max(0.003, float(rms.max()) * 0.14, float(np.quantile(rms, 0.20)) * 3)
    active = rms >= threshold
    # Bridge short (<=60ms) quiet gaps inside a word, but preserve long pauses.
    positions = np.flatnonzero(active)
    if len(positions) == 0:
        return []
    islands = []
    start = last = int(positions[0])
    for pos in positions[1:]:
        pos = int(pos)
        if pos - last > 7:
            if (last - start + 1) * hop >= rate * 0.08:
                islands.append((max(0., start * hop / rate - .12),
                                min(len(audio) / rate, (last * hop + win) / rate + .10)))
            start = pos
        last = pos
    if (last - start + 1) * hop >= rate * 0.08:
        islands.append((max(0., start * hop / rate - .12),
                        min(len(audio) / rate, (last * hop + win) / rate + .10)))
    return islands


def make_windows(samples, rate=16000, max_seconds=8, hop_seconds=.20):
    """Scan first 8 seconds; include partial last-second windows with zero-padding."""
    audio = np.asarray(samples, dtype=np.float32)
    if audio.ndim != 1 or not len(audio) or not np.isfinite(audio).all():
        raise ValueError('Expected valid mono audio')
    if rate != 16000:
        raise ValueError('Expected 16 kHz audio')
    audio = audio[:int(max_seconds * rate)]
    n = rate
    duration = len(audio) / rate
    windows = []
    if duration <= 1.1:
        # Single-word first, but also examine trailing fragments for quick phrases
        # such as 'hi up' spoken inside a one-second recording.
        windows.append(Window(0, round(duration, 3), 'original recording', audio[:n]))
        if duration >= 0.65:
            hop = int(hop_seconds * rate)
            for start in range(hop, max(hop, len(audio)-int(.15*rate)), hop):
                windows.append(Window(round(start/rate, 3), round(duration, 3),
                                      'short-clip search', audio[start:]))
        for start_s, end_s in _regions(audio, rate):
            start = round(start_s*rate)
            end = min(len(audio), round(end_s*rate))
            if end > start:
                windows.append(Window(round(start_s, 3), round(end_s, 3),
                                      'isolated sound (heuristic)', audio[start:end][:n]))
        return windows
    # Existing onset alignment remains as a candidate, to preserve STOP behaviour.
    onset_audio, onset_metadata = choose_speech_window(audio, rate)
    onset_start = onset_metadata['window_start_s']
    windows.append(Window(onset_start,
                          min(duration, onset_start + 1.0), 'speech onset', onset_audio))
    # Search several starts instead of assuming the first word is the command.
    hop = round(hop_seconds * rate)
    # Include late (short) word even if remaining duration is <1 second.
    for start in range(0, max(1, len(audio) - int(.12*rate)), hop):
        end = min(start + n, len(audio))
        windows.append(Window(round(start / rate, 3), round(end / rate, 3),
                              'overlap', audio[start:end]))
    # Isolated energy islands help when a recording contains more than one word.
    for start_s, end_s in _regions(audio, rate):
        start = round(start_s * rate)
        end = min(len(audio), round(end_s * rate))
        if end > start:
            windows.append(Window(round(start_s, 3), round(end_s, 3),
                                  'isolated sound (heuristic)', audio[start:end][:n]))
    return windows


def _consensus_candidates(audio, windows, probabilities, labels, threshold, rate):
    """Conservative candidate ranking. Never accept one lucky high-confidence crop.

    For each short sound region, average probabilities from crops that cover the
    WHOLE sound. Reject ambiguous/conflicting evidence. This is exploratory;
    it does not guarantee correct speech recognition or safe actions.
    """
    regions = _regions(audio, rate)
    energies = np.array([float(np.sqrt(np.mean(w.audio ** 2)))
                         for w in windows], dtype=np.float32)
    peaks = np.array([float(np.max(np.abs(w.audio)))
                      for w in windows], dtype=np.float32)
    if not len(energies):
        return [], 0
    energy_floor = max(.0003, float(energies.max()) * .12)
    peak_floor = max(.001, float(peaks.max()) * .16)
    eligible = (energies >= energy_floor) & (peaks >= peak_floor)
    proposals = []
    for start, end in regions:
        # If a region is longer than one second, it is not an isolated keyword.
        if end-start > 1.08:
            continue
        # Do not pick arbitrary fragments: use only windows containing the sound
        # from beginning to end, allowing 80 ms tolerance at its edges.
        covering = [i for i,w in enumerate(windows)
                    if eligible[i] and w.start <= start+.08
                    and w.end >= end-.08]
        if not covering:
            continue
        scores = np.mean(np.stack([probabilities[i] for i in covering]), axis=0)
        order = np.argsort(scores)[::-1]
        first, second = int(order[0]), int(order[1])
        label = labels[first]
        confidence = float(scores[first])
        margin = float(scores[first] - scores[second])
        votes = sum(int(np.argmax(probabilities[i]) == first) for i in covering)
        agreement = votes / len(covering)
        # The model can be confidently wrong. These are screening rules,
        # not an operational/safety guarantee. Prefer 'uncertain' to a false act.
        agreed = len(covering) >= 2 and agreement >= .67
        accepted = (label in COMMANDS and confidence >= threshold
                    and margin >= .15 and agreed)
        proposals.append({
            'command': label,
            'confidence': round(confidence, 4),
            'second_choice': labels[second],
            'second_confidence': round(float(scores[second]), 4),
            'margin': round(margin, 4),
            'start_s': round(float(start), 3),
            'end_s': round(float(end), 3),
            'supporting_windows': len(covering),
            'agreeing_windows': votes,
            'agreement': round(float(agreement), 3),
            'accepted': bool(accepted),
            'reason': ('candidate accepted by provisional consensus rule'
                       if accepted else
                       'uncertain: insufficient confidence, margin, or agreement'),
            '_probs': scores,
        })
    return proposals, int(np.sum(eligible))


def scan_recording(audio, predictor):
    """Analyse likely sound regions; do NOT perform browser actions."""
    import torch
    begin = perf_counter()
    audio = np.asarray(audio, dtype=np.float32)
    windows = make_windows(audio, rate=predictor.sample_rate)
    probabilities = []
    for offset in range(0, len(windows), 12):
        batch = torch.cat([predictor.preprocess(win.audio)
                           for win in windows[offset:offset + 12]], dim=0)
        with torch.inference_mode():
            probabilities.extend(torch.softmax(predictor.net(batch), dim=1).numpy())

    candidates, eligible_windows = _consensus_candidates(
        audio, windows, probabilities, predictor.labels,
        predictor.threshold, predictor.sample_rate
    )
    # Order by time for multiword audio. Do not automatically map the first
    # high score to browser actions.
    candidates.sort(key=lambda p: p['start_s'])
    accepted_candidates = [p for p in candidates if p['accepted']]
    best = (accepted_candidates[0] if accepted_candidates else
            max(candidates, key=lambda p: p['confidence']) if candidates else None)
    if best is None:
        label = 'unknown'
        confidence = 0.0
        probs = {name: 0.0 for name in predictor.labels}
        reason = 'No isolated speech region found; please try again'
        accepted = False
        audio_window = {'alignment': 'no reliable word segment',
                        'window_start_s': 0.0,
                        'window_end_s': 0.0}
    else:
        label = best['command']
        confidence = best['confidence']
        probs = {name: round(float(v), 6) for name, v in
                 zip(predictor.labels, best['_probs'])}
        accepted = bool(accepted_candidates)
        reason = (best['reason'] if accepted else
                  'Uncertain recognition; do not trigger any browser action')
        audio_window = {'alignment': 'whole-word consensus (experimental)',
                        'window_start_s': best['start_s'],
                        'window_end_s': best['end_s']}
    # Do not include numpy arrays in JSON.
    visible_candidates = [{k: v for k, v in p.items() if k != '_probs'}
                          for p in candidates]
    return {
        'command': label,
        'confidence': round(float(confidence), 6),
        'accepted': bool(accepted),
        'reason': reason,
        'threshold': predictor.threshold,
        'probabilities': probs,
        'latency_ms': round((perf_counter() - begin) * 1000, 2),
        'audio_window': audio_window,
        'scan': {'windows_checked': len(windows),
                 'scanned_seconds': round(min(len(audio)/predictor.sample_rate, 8.0), 2),
                 'possible_commands': [p for p in visible_candidates if p['accepted']],
                 'candidates': visible_candidates,
                 'energy_eligible_windows': eligible_windows,
                 'warning': ('Results are provisional: consensus can still be wrong. '
                             'Do not trigger automatic browser actions from this page.')},
        'note': ('Experimental isolated-word consensus. The model was trained '
                 'on single-word clips; arbitrary phrases are not reliable.')
    }
