# VoicePilot

VoicePilot is an MSc project at the University of Roehampton. The aim is to explore how a small vocabulary of spoken commands can support hands-free computer interaction, particularly for people who find mouse and keyboard use difficult.

The project has two parts: a local Flask application for testing the trained speech model, and an optional Chrome extension for browser interaction. The trained model recognises six English commands (yes, no, up, down, stop and go), plus unknown speech and silence. Longer phrases use a separate, optional Vosk recogniser.

## Results

Three models were trained using the same Speech Commands v2 splits (23,584 training, 2,800 validation and 3,216 test examples; eight balanced classes, seed 42).

| Model | Validation accuracy | Validation macro F1 |
| --- | ---: | ---: |
| GRU baseline | 96.79% | 96.78% |
| BiLSTM | 96.89% | 96.89% |
| CRNN-BiLSTM | 97.57% | 97.57% |

The CRNN-BiLSTM was selected using validation macro F1. On the held-out test set its accuracy was 97.64% and macro F1 was 97.63%. With additional held-out background noise at nominal 10 dB SNR (silence examples unchanged), accuracy was 94.65%. The validation-selected confidence threshold is 0.36. These are dataset results, not a guarantee of real-world performance.

Local application testing on Windows 11 and an AMD CPU gave:

- Notebook/application parity: all three inputs passed (all eight probabilities, tolerance 0.0005).
- Invalid input handling: unsupported file and empty WAV both returned HTTP 400.
- Unseen recordings: four of six were correctly accepted. STOP was classified as silence, and GO was rejected for insufficient confidence.
- Warm single-WAV Flask test-client request: 7.00 ms; median of ten requests: 6.97 ms. These exclude network and microphone capture.

The recorded evidence is in `evidence/`. Model weights, configuration and evaluation files are in `artifacts/`.

## Run the application

Python 3.11 or 3.12 on Windows is recommended. From the repository root in PowerShell:

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m backend.app
```

If using Python 3.12, replace `py -3.11` with `py -3.12`. Alternatively, double-click `SETUP_AND_START_WINDOWS.bat` for initial setup. After that, use `START_VOICEPILOT_WINDOWS.bat`.

On Linux or macOS:

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m backend.app
```

Open http://127.0.0.1:8765/health and check `model_loaded: true` and `architecture: CRNN-BiLSTM`. Then open http://127.0.0.1:8765/. The supplied trained checkpoint loads directly from `artifacts/`; no Colab or retraining is needed. Initial package installation needs internet access; keyword inference runs locally on CPU afterwards. Keep the server on localhost.

Record a single clear word or upload an audio file. The page displays a prediction, confidence, acceptance decision and details. It does not perform browser actions. Longer recordings use an experimental window-consensus method.

## Chrome extension

1. Keep the local server running.
2. In Chrome open `chrome://extensions`, enable Developer mode and choose Load unpacked.
3. Select the `extension` folder. Open the popup and grant microphone permission.
4. Select **Audio sequence model · six keywords** for the trained model. Disable named activation in this mode.
5. Test recognition with automatic actions off. On an ordinary webpage, grant site permission and test manual controls before enabling automatic voice actions.

For wake-up, sleep and longer phrases, close the server and run `INSTALL_OFFLINE_PHRASES_WINDOWS.bat`. This downloads the separately supplied Vosk English model and installs its dependency. Restart the server, check `phrase_model_installed: true` at `/health`, and choose **Offline commands (recommended)**. Enable named activation, start listening and say "Hello VoicePilot", then a command such as "scroll down". Say "go to sleep" to disarm a named session. Sleep still listens for the wake phrase; use Stop to turn off the microphone.

Browser controls depend on the active page and permissions. The demo gallery supports local photos and videos. Native PowerPoint control is optional and Windows-only; see the extension instructions. The popup includes high-contrast and reduced-motion options and an optional mic dock.

The extended phrase recogniser is not the model evaluated in the table above.

## Training

Open `notebooks/VoicePilot_Training.ipynb` in Colab, select a GPU runtime, upload the repository ZIP with the `VoicePilot/` top-level folder and run the cells. Alternatively:

```sh
python -m pip install -r requirements-training.txt
python -m training.train --epochs 40 --batch 64 --cap 0
```

Training downloads the official dataset and selects a model using validation macro F1. A full run replaces the local `artifacts/` output. Save a copy of the supplied checkpoint and evidence before retraining. The included notebook is runnable source; the saved executed notebook with outputs must be obtained from the original Colab session for submission. The supplied metrics record the actual training run.

## Repeat the tests

The original parity WAVs are not committed because the assessment excludes dataset audio. Copy `artifacts/parity_audio/` from the original trained export into this repository, or reconstruct the same three clips from the official dataset:

```sh
python -m pip install -r requirements-training.txt
python -m training.prepare_parity
python -m training.verify_application
```

If restoring the original WAVs, the first two commands are unnecessary. On Windows with the environment active, `VERIFY_UPDATED_MODEL_WINDOWS.bat` runs the verification. Add independently recorded audio and a manifest in `local_unseen/` to repeat unseen testing. Keep those recordings private. The script saves new local evidence to `artifacts/application_evidence.json`; the original evidence in `evidence/` is preserved.

```sh
python -m unittest discover -s tests -v
```

The JavaScript tests can be run with Node.js using `RUN_TESTS_WINDOWS.bat` or `node tests/test_browser_routing.js` and the other `test_*.js` files. See `docs/TESTING.md` for scope. Some older unit tests use a small historical CNN checkpoint, retained for regression testing only.

## Folder guide

| Folder | Contents |
| --- | --- |
| `backend` | Flask server, audio preprocessing, model inference, web interface and local image |
| `extension` | Chrome extension, popup, microphone capture and browser actions |
| `training` | Training, parity input preparation and application verification |
| `notebooks` | Recurrent model Colab notebook |
| `artifacts` | Trained model, labels, configuration and recorded evaluation |
| `evidence` | Saved local application testing results |
| `tests` | Python and JavaScript checks, manual test matrix |
| `docs` | Architecture, usage, limitations and assessment checklists |
| `local_unseen` | Instructions for private local recordings; no audio included |

## Limitations and attribution

This is a research prototype, not a validated assistive device. Short isolated English keywords are the main scope. Confidence does not guarantee correctness; room noise, microphone quality, speech differences and segmentation may affect recognition. No clinical or accessibility-user study is claimed. Optional phrase recognition, personalisation and desktop control are not covered by the keyword model metrics.

The training dataset is Google Speech Commands v2, CC BY 4.0. See `docs/DATASET_AND_CREDITS.md` for source links and `docs/AI_USE_DECLARATION.md` for assistance disclosure. Review the declaration against the university's required format before submission.
