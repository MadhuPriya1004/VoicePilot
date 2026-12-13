# Repository packaging checks

The uploaded working project was reorganised for GitHub. The latest HTML interface, Chrome extension source, trained recurrent checkpoint and recorded application evidence were preserved without changing their contents. The Flask default checkpoint path and setup script now point to the single copy in `artifacts/`. The verification script has a clearer missing-parity-input error; a separate preparation script reconstructs the original three parity clips from the official dataset. The notebook's upload path was updated for the new folder name.

Checks performed on the reorganised package:
- Python source parsed successfully.
- 12 Python unittest checks passed, including recurrent export/reload and legacy inference checks.
- All five Node.js test suites passed (browser routing, direct actions, phrase/session logic, worker session logic and video playback).
- SHA-256 comparison confirmed the selected model was unchanged; HTML and evidence files were also byte-identical to the upload.

These are packaging and source checks, not a new laptop experiment. Flask was unavailable in the packaging environment, so a full clean Windows startup and installed Chrome extension retest were not performed here. The original recorded parity and latency results remain in `evidence/`. The original executed recurrent training notebook was not present in the uploaded project; save it from Colab before final submission.

The GitHub package excludes the Windows virtual environment, caches, downloaded Vosk weights, private voice recordings, dataset parity clips, historical reports and obsolete result files. The small historical CNN checkpoint is retained only for regression tests and the explicit legacy demo. Keep the original working project and trained export privately.
