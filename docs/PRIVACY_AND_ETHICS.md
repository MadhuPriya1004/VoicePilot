# Privacy, ethics, accessibility and responsible claims

- Audio is sent to the **local** server at 127.0.0.1 for recognition, not to an online transcription API. First-time setup downloads Python packages and the external Vosk model. Chrome TTS/OS voice behaviour may vary.
- Microphone is OFF until the user clicks Start. Standby mode still listens locally for the wake phrase. Closing the popup does NOT stop an already-running microphone; use Stop.
- Personal names are stored as opt-in Chrome local extension preferences, **not website cookies**. Clear them with the extension's Clear my memory button or Chrome extension data removal. No personal audio is included in this ZIP.
- Do not use the extension to control financial websites, send messages or enter private information based on uncertain recognition. No authentication guarantees.
- The recogniser can perform poorly for accents, whispering, background conversations, hearing/motor limitations, older speakers, or noisy rooms. Report failure rates, not just success clips. Allow manual fallback and large controls.
- The PowerPoint companion is OFF by default and only acts on a slide show that the user starts. Only Windows/PowerPoint COM is supported.
- Google Speech Commands v2 is CC BY 4.0; respect citation and dataset terms. The Vosk model must be downloaded from its publisher under its own licensing terms. Attribution goes in the final report.
- No unverified test scores or fake evaluation data should be submitted. Colab personal recordings must be consensual and kept private.
