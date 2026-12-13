"""Rebuild the three saved parity inputs from the original dataset, without retraining."""
import argparse
import json
from pathlib import Path
import numpy as np
import soundfile as sf

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--data', default='data/speech_commands_v0.02')
    parser.add_argument('--artifacts', default='artifacts')
    args = parser.parse_args()
    data = Path(args.data)
    artifacts = Path(args.artifacts)
    references = json.loads((artifacts / 'parity_reference.json').read_text())
    if any(not (data / row['source']).is_file() for row in references):
        from training.train import download_data
        data = download_data(data)
    output = artifacts / 'parity_audio'
    output.mkdir(parents=True, exist_ok=True)
    for row in references:
        audio, rate = sf.read(data / row['source'], dtype='float32', always_2d=True)
        if rate != 16000:
            raise ValueError(f'Unexpected sample rate for {row["source"]}')
        audio = audio.mean(axis=1)[:16000]
        audio = np.pad(audio, (0, 16000 - len(audio))).astype('float32')
        sf.write(output / row['file'], audio, 16000, subtype='FLOAT')
        print(f'Prepared {row["file"]}')

if __name__ == '__main__':
    main()
