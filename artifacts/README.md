# Trained model and results

The checkpoint `voicepilot_recurrent_best.pt` is the selected CRNN-BiLSTM model from the supplied Colab export. It includes the learned weights, preprocessing normalisation, architecture, labels and threshold. The JSON configuration and CSV/JSON result files record the same experiment.

`parity_reference.json` records the notebook probabilities and original dataset-relative file names for three held-out clips. The audio itself is excluded from the repository. Restore it from the original export or run `python -m training.prepare_parity` after installing training dependencies. New application evidence is written locally here, not over the saved evidence in `evidence/`.
