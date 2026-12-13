"""Shared log-mel frontend and audio sequence models for VoicePilot v3."""
from functools import lru_cache
import numpy as np
import torch
from torch import nn
import librosa

LABELS = ['yes', 'no', 'up', 'down', 'stop', 'go', 'unknown', 'silence']
CONFIG = {'sample_rate': 16000, 'n_samples': 16000, 'n_fft': 400,
          'hop_length': 160, 'n_mels': 64, 'fmin': 20, 'fmax': 7600,
          'center': False, 'log_floor': 1e-6}
ARCHITECTURES = ('GRU', 'BiLSTM', 'CRNN-BiLSTM')

@lru_cache(maxsize=8)
def _filters(device):
    return (torch.hann_window(CONFIG['n_fft'], device=device),
            torch.tensor(librosa.filters.mel(sr=16000, n_fft=400, n_mels=64,
                         fmin=20, fmax=7600), device=device))


def logmel(wave):
    """[batch, 16000] -> [batch, 64, 98], no per-clip peak normalisation."""
    window, mel = _filters(str(wave.device))
    spec = torch.stft(wave, n_fft=400, hop_length=160, win_length=400,
                      window=window, center=False, return_complex=True).abs().square()
    return (mel @ spec).clamp_min(CONFIG['log_floor']).log()


class AttentionPool(nn.Module):
    def __init__(self, width):
        super().__init__()
        self.score = nn.Linear(width, 1)

    def forward(self, x):
        return (x * self.score(x).softmax(dim=1)).sum(dim=1)


class SequenceKWS(nn.Module):
    def __init__(self, architecture):
        super().__init__()
        if architecture not in ARCHITECTURES:
            raise ValueError(f'Unknown architecture: {architecture}')
        self.architecture = architecture
        if architecture == 'CRNN-BiLSTM':
            self.front = nn.Sequential(
                nn.Conv2d(1, 32, 3, padding=1, bias=False), nn.BatchNorm2d(32), nn.GELU(),
                nn.MaxPool2d((2, 2)), nn.Conv2d(32, 48, 3, padding=1, bias=False),
                nn.BatchNorm2d(48), nn.GELU(), nn.MaxPool2d((2, 1)), nn.Dropout(0.15))
            self.project = nn.Linear(48 * 16, 128)
        else:
            self.front = None
            self.project = nn.Linear(64, 128)
        self.norm = nn.LayerNorm(128)
        recurrent = nn.GRU if architecture == 'GRU' else nn.LSTM
        bidirectional = architecture != 'GRU'
        self.rnn = recurrent(128, 128, num_layers=2, dropout=0.2,
                             batch_first=True, bidirectional=bidirectional)
        width = 256 if bidirectional else 128
        self.pool = AttentionPool(width)
        self.head = nn.Sequential(nn.LayerNorm(width), nn.Dropout(0.3), nn.Linear(width, len(LABELS)))

    def forward(self, x):
        if self.front is not None:
            x = self.front(x).permute(0, 3, 1, 2).flatten(2)
        else:
            x = x.squeeze(1).transpose(1, 2)
        x = self.norm(self.project(x))
        x, _ = self.rnn(x)
        return self.head(self.pool(x))
