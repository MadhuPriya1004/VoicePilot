# Testing guide

Run the verification as described in the main README. The parity test compares all eight class probabilities for each of three one-second WAVs. The maximum allowed absolute difference is 0.0005. Invalid inputs must return HTTP 400 and an error. Unseen recordings are labelled by the tester; both the predicted label and acceptance decision matter. Timing uses warm Flask test-client requests and excludes browser capture and networking.

Run `python -m unittest discover -s tests -v` for unittest-based tests. If pytest is available, `python -m pytest tests/test_offline_phrases.py` runs the additional function-based tests. JavaScript tests use Node.js and mocked Chrome APIs; they are not a substitute for testing a loaded extension.

Manual checks: test microphone start/stop, upload, confidence display, rejection, keyboard focus, dwell activation, reduced motion, high contrast, site permissions and browser actions. In optional phrase mode, check wake, sleep and no action during sleep. Record failures as well as successes. Do not claim gallery or desktop features have passed unless actually tested.
