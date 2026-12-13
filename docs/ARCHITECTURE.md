# VoicePilot v3 architecture
Browser (WAV upload or 16 kHz mono PCM) -> Flask `/predict` -> `VoicePilotPredictor` -> fixed-length log-mel -> training-only normalisation -> selected GRU / BiLSTM / CRNN-BiLSTM -> 8-class softmax -> confidence rejection -> JSON -> browser result.

Export stores architecture, weights, label order, frontend configuration, mean/std, sample rate, threshold, seed. All inference is local on CPU. The extension's optional phrase recogniser is separate (Vosk); long clips use experimental consensus windows. Neither feature is evidence of recurrent model phrase recognition. Legacy CNN checkpoint is retained but never selected automatically.
