"""Local-only Flask API compatible with the VoicePilot Chrome MV3 extension.
Supports one-second float-PCM JSON from the Chrome extension and WAV, MP3,
M4A, MP4, and WebM uploads and browser microphone recordings.
Uses FFmpeg for compressed audio; long recordings are scanned for possible commands.
Does not save recordings, and never fabricates predictions if weights are missing.
"""
import io
import os
import subprocess
import tempfile
from pathlib import Path
import numpy as np
import soundfile as sf
import librosa
import imageio_ffmpeg
from flask import Flask, jsonify, request, send_from_directory
try:
    from .offline_phrases import transcribe as transcribe_phrase, model_installed
except ImportError:
    from offline_phrases import transcribe as transcribe_phrase, model_installed
try:
    from .model import VoicePilotPredictor
    from .audio_window import choose_speech_window
    from .phrase_scan import scan_recording
except ImportError:
    from model import VoicePilotPredictor
    from audio_window import choose_speech_window
    from phrase_scan import scan_recording

ROOT = Path(__file__).resolve().parent
MODEL_PATH = Path(os.environ.get('VOICEPILOT_MODEL', ROOT.parent/'artifacts'/'voicepilot_recurrent_best.pt'))
THRESHOLD = float(os.environ['VOICEPILOT_THRESHOLD']) if 'VOICEPILOT_THRESHOLD' in os.environ else None
import torch
torch.set_num_threads(int(os.environ.get('VOICEPILOT_CPU_THREADS', '2')))
app = Flask(__name__)
app.config['MAX_CONTENT_LENGTH'] = 16 * 1024 * 1024  # Up to 16 MB compressed upload

@app.after_request
def prevent_stale_results(response):
    # Stop the browser caching an older page or API response between test recordings.
    response.headers['Cache-Control'] = 'no-store, max-age=0'
    return response

PREDICTOR = None
PERSONAL_PREDICTOR = None
PERSONAL_ERROR = ''
PERSONAL_PATH = ROOT / 'personal_profiles' / 'temporalcnn_personal_experimental.pt'
LOAD_ERROR = ''
try:
    PREDICTOR = VoicePilotPredictor(MODEL_PATH, threshold=THRESHOLD)
except Exception as exc:
    LOAD_ERROR = str(exc)

# The personalised model is optional, never fabricated.
if PERSONAL_PATH.exists():
    try:
        PERSONAL_PREDICTOR = VoicePilotPredictor(PERSONAL_PATH, threshold=THRESHOLD)
    except Exception as exc:
        PERSONAL_ERROR = str(exc)



# Optional native PowerPoint slideshow control: Windows COM only, explicitly opt-in.
# No arbitrary desktop keyboard/mouse injection and no remote network binding.
DESKTOP_SLIDES_ENABLED = os.environ.get('VOICEPILOT_ENABLE_POWERPOINT', '0') == '1'

def control_powerpoint_slide(direction):
    if os.name != 'nt':
        raise RuntimeError('Native PowerPoint control requires Windows')
    if direction not in ('next', 'previous'):
        raise ValueError('Unknown slide direction')
    try:
        import pythoncom
        import win32com.client
    except ImportError as exc:
        raise RuntimeError('Install optional pywin32 package using ENABLE_POWERPOINT_WINDOWS.bat') from exc
    pythoncom.CoInitialize()
    try:
        app = win32com.client.GetActiveObject('PowerPoint.Application')
        if app.SlideShowWindows.Count < 1:
            raise RuntimeError('Start the PowerPoint Slide Show first (F5)')
        view = app.SlideShowWindows(1).View
        if direction == 'next': view.Next()
        else: view.Previous()
        return f'PowerPoint {direction} slide requested'
    finally:
        pythoncom.CoUninitialize()

@app.post('/desktop/slide')
def desktop_slide():
    if not DESKTOP_SLIDES_ENABLED:
        return jsonify(ok=False,error='Desktop slides disabled; use ENABLE_POWERPOINT_WINDOWS.bat first'),403
    origin=request.headers.get('Origin','')
    if not origin.startswith('chrome-extension://'):
        return jsonify(ok=False,error='Only the local VoicePilot Chrome extension can request slides'),403
    payload=request.get_json(silent=True) or {}
    try:
        message=control_powerpoint_slide(payload.get('direction'))
        return jsonify(ok=True,message=message)
    except (ValueError,RuntimeError,Exception) as exc:
        return jsonify(ok=False,error=str(exc)),409

@app.get('/')
def index():
    return send_from_directory(ROOT, 'index.html')



@app.get('/assets/<path:filename>')
def assets(filename):
    return send_from_directory(ROOT / 'assets', filename)

@app.get('/health')
def health():
    return jsonify(model_loaded=PREDICTOR is not None,
                   error=LOAD_ERROR or None,
                   architecture=PREDICTOR.architecture if PREDICTOR else None,
                   labels=PREDICTOR.labels if PREDICTOR else [],
                   threshold=PREDICTOR.threshold if PREDICTOR else None,
                   device='cpu',
                   phrase_model_installed=model_installed(),
                   personal_model_loaded=PERSONAL_PREDICTOR is not None,
                   personal_model_error=PERSONAL_ERROR or None,
                   desktop_slides_enabled=DESKTOP_SLIDES_ENABLED)



SUPPORTED = {'.wav', '.mp3', '.m4a', '.mp4', '.webm', '.ogg'}


def decode_uploaded_audio(upload):
    """Return 16-kHz mono float samples from a user-selected file.

    FFmpeg is supplied by the imageio-ffmpeg dependency, so users do not need
    to install ffmpeg separately. Uploads stay in a temporary directory and
    are removed before prediction returns.
    """
    suffix = Path(upload.filename or '').suffix.lower()
    if suffix not in SUPPORTED:
        raise ValueError('Supported files: WAV, MP3, M4A, MP4, WebM, OGG')

    data = upload.read()
    if not data:
        raise ValueError('The audio file is empty')

    if suffix == '.wav':
        try:
            sound, rate = sf.read(io.BytesIO(data), dtype='float32', always_2d=True)
        except Exception as exc:
            raise ValueError('Cannot read this WAV recording') from exc
        if rate <= 0 or rate > 192000 or len(sound) < rate * 0.1:
            raise ValueError('The recording must contain at least 0.1 seconds of audio')
        if len(sound) > rate * 20:
            sound = sound[:int(rate * 20)]
        pcm = sound.mean(axis=1)
        if rate != 16000:
            pcm = librosa.resample(pcm, orig_sr=rate, target_sr=16000)
        return np.asarray(pcm, dtype=np.float32)

    with tempfile.TemporaryDirectory(prefix='voicepilot_decode_') as tmp:
        filename = Path(tmp) / ('uploaded' + suffix)
        filename.write_bytes(data)
        cmd = [imageio_ffmpeg.get_ffmpeg_exe(), '-nostdin', '-hide_banner',
               '-loglevel', 'error', '-i', str(filename), '-vn', '-t', '20',
               '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1']
        try:
            result = subprocess.run(cmd, stdout=subprocess.PIPE,
                                    stderr=subprocess.PIPE, timeout=30, check=False)
        except subprocess.TimeoutExpired as exc:
            raise ValueError('Audio decoding timed out') from exc
        except OSError as exc:
            raise ValueError('Audio decoder is unavailable') from exc
        if result.returncode != 0 or not result.stdout:
            raise ValueError('Unable to decode audio. Check the file is a supported, playable recording.')
        pcm = np.frombuffer(result.stdout, dtype='<f4').copy()
        if len(pcm) < 1600:
            raise ValueError('The recording must contain at least 0.1 seconds of audio')
        return pcm


def read_audio():
    """Decode one clip. JSON path preserves 16kHz PCM from browser extension."""
    if 'file' in request.files:
        upload = request.files['file']
        pcm = decode_uploaded_audio(upload)
        # Uploaded clips, including short multiword phrases, use diagnostic scanning.
        # The extension's real-time 1-second JSON path remains unchanged.
        if len(pcm) <= 16000:
            return pcm, {'alignment': 'original one-second clip', 'window_start_s': 0.0,
                         'window_end_s': round(len(pcm)/16000, 3)}, request.form.get('profile', 'general')
        return pcm, None, request.form.get('profile', 'general')

    if not request.is_json:
        raise ValueError('Send an audio file in form field "file" or JSON float audio')
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        raise ValueError('Invalid JSON object')
    if payload.get('sample_rate') != 16000:
        raise ValueError('JSON audio must have sample_rate=16000')
    samples = payload.get('samples')
    if not isinstance(samples, list) or not 10000 <= len(samples) <= 20000:
        raise ValueError('Expected around one second of 16kHz mono PCM samples')
    try:
        pcm = np.asarray(samples, dtype=np.float32)
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError('Invalid audio samples') from exc
    return pcm, {'alignment': 'original (live one-second stream)',
                 'window_start_s': 0.0, 'window_end_s': round(len(pcm)/16000,3)}, payload.get('profile','general')


@app.post('/predict')
def predict():
    if PREDICTOR is None:
        return jsonify(error=f'Model unavailable: {LOAD_ERROR}'), 503
    try:
        samples, window, profile = read_audio()
        if profile not in ('general', 'personal'):
            raise ValueError('Unknown model profile')
        predictor = PERSONAL_PREDICTOR if profile == 'personal' else PREDICTOR
        if predictor is None:
            return jsonify(error='Personal model is not trained or installed yet. Use general mode.'), 409
        if window is None:
            result = scan_recording(samples, predictor)
        else:
            result = predictor.predict(samples)
            result['audio_window'] = window
        result['model_profile'] = profile
        result['architecture'] = predictor.architecture
        return jsonify(result)
    except ValueError as exc:
        return jsonify(error=str(exc), accepted=False), 400
    except Exception:
        app.logger.exception('Audio inference error')
        return jsonify(error='Could not process audio', accepted=False), 500




@app.post('/phrase')
def phrase():
    # Explicitly opt-in locally installed Vosk model; no web APIs.
    if not model_installed():
        return jsonify(error='Phrase recognition not installed. Run INSTALL_OFFLINE_PHRASES_WINDOWS.bat'), 503
    try:
        if not request.is_json:
            raise ValueError('Expected JSON audio')
        p=request.get_json(silent=True)
        if not isinstance(p,dict) or p.get('sample_rate')!=16000:
            raise ValueError('Expected 16kHz JSON audio')
        samples=p.get('samples')
        if not isinstance(samples,list) or not 4000<=len(samples)<=80000:
            raise ValueError('Expected 0.25 to 5 seconds of audio')
        result=transcribe_phrase(samples,p.get('extra_phrases'), free_form=bool(p.get('free_form',False)))
        result['accepted']=False  # Worker decides whether the phrase maps to an action
        return jsonify(result)
    except (ValueError, RuntimeError) as exc:
        return jsonify(error=str(exc), accepted=False),400
    except Exception:
        app.logger.exception('Offline phrase recognizer failed')
        return jsonify(error='Could not process phrase', accepted=False),500

if __name__ == '__main__':
    # Do not use 0.0.0.0 or expose this prototype on the internet.
    app.run(host='127.0.0.1', port=8765, debug=False, threaded=True)
