# Dataset and credits

- Pete Warden (2018), *Speech Commands: A Dataset for Limited-Vocabulary Speech Recognition*, https://arxiv.org/abs/1804.03209.
- Speech Commands v2 archive: https://storage.googleapis.com/download.tensorflow.org/data/speech_commands_v0.02.tar.gz. The dataset is distributed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). The training pipeline selects eight classes, converts audio to log-mel features, and applies augmentation. Dataset files are not committed.
- Vosk optional recogniser: https://alphacephei.com/vosk/ and https://alphacephei.com/vosk/models. The installer downloads `vosk-model-small-en-us-0.15`; its publisher lists Apache 2.0 licensing. It is separate from the trained model and is not included.
- The supplied VoicePilot v2 project was the starting point for the extension and historical CNN. The recurrent implementation and interface revisions were developed with ChatGPT assistance. The hero illustration was generated for the project; it is not an official university photograph or logo.
- Python libraries and Chrome APIs are used under their respective terms. The repository does not assign a new licence to third-party code or model files. See the AI assistance declaration.
