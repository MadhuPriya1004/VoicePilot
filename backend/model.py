"""CPU inference for recurrent log-mel models and the historical MFCC CNN."""
from pathlib import Path
from time import perf_counter
import numpy as np
import librosa
import torch
try:
    from .recurrent import ARCHITECTURES, CONFIG, SequenceKWS, logmel
except ImportError:
    from recurrent import ARCHITECTURES, CONFIG, SequenceKWS, logmel
from torch import nn

COMMANDS = ('yes', 'no', 'up', 'down', 'stop', 'go')
EXPECTED_LABELS = list(COMMANDS) + ['unknown', 'silence']


class TemporalCNN(nn.Module):
    """Two convolutional layers + adaptive spatial pooling, as trained in Colab."""
    def __init__(self):
        super().__init__()
        self.conv1 = nn.Conv2d(1, 32, kernel_size=3, padding=1)
        self.pool1 = nn.MaxPool2d(2)
        self.conv2 = nn.Conv2d(32, 64, kernel_size=3, padding=1)
        self.pool2 = nn.MaxPool2d(2)
        self.global_pool = nn.AdaptiveAvgPool2d((2, 4))
        self.classifier = nn.Linear(64 * 2 * 4, 8)

    def forward(self, x):
        x = self.pool1(torch.relu(self.conv1(x)))
        x = self.pool2(torch.relu(self.conv2(x)))
        return self.classifier(self.global_pool(x).flatten(1))


class VoicePilotPredictor:
    def __init__(self, checkpoint_path, threshold=None):
        checkpoint = torch.load(Path(checkpoint_path), map_location='cpu', weights_only=True)
        self.architecture = checkpoint.get('architecture')
        self.threshold = float(checkpoint.get('threshold', 0.80) if threshold is None else threshold)
        if not 0.0 <= self.threshold <= 1.0:
            raise ValueError('Threshold must be between 0 and 1')
        if checkpoint['labels'] != EXPECTED_LABELS:
            raise ValueError('Unexpected label order in checkpoint')
        self.labels = list(checkpoint['labels'])
        self.sample_rate = int(checkpoint['sample_rate'])
        self.n_samples = int(checkpoint['n_samples'])
        if self.sample_rate != 16000 or self.n_samples != 16000:
            raise ValueError('Expected 16kHz, one-second configuration')
        self.mean = checkpoint['mean'].detach().cpu().numpy().astype('float32')
        self.std = checkpoint['std'].detach().cpu().numpy().astype('float32')
        if self.architecture == 'TemporalCNN':
            self.mfcc_config = dict(checkpoint['mfcc_config'])
            self.net = TemporalCNN().cpu()
            shape = (1, 40, 1)
        elif self.architecture in ARCHITECTURES:
            if checkpoint.get('feature_config') != CONFIG:
                raise ValueError('Unexpected log-mel feature configuration')
            self.net = SequenceKWS(self.architecture).cpu()
            shape = (1, 64, 1)
        else:
            raise ValueError('Unsupported model architecture')
        if self.mean.shape != shape or self.std.shape != shape or not np.isfinite(self.mean).all() or not np.isfinite(self.std).all() or np.any(self.std <= 0):
            raise ValueError('Invalid feature normalisation')
        self.net.load_state_dict(checkpoint['model_state_dict'], strict=True)
        self.net.eval()

    def preprocess(self, audio):
        audio = np.asarray(audio, dtype=np.float32)
        if audio.ndim != 1 or len(audio) == 0:
            raise ValueError('Expected mono audio samples')
        if not np.isfinite(audio).all() or float(np.max(np.abs(audio))) > 1.5:
            raise ValueError('Audio must contain finite, normalised samples')
        if len(audio) < self.n_samples:
            audio = np.pad(audio, (0, self.n_samples-len(audio)))
        else:
            audio = audio[:self.n_samples]
        if self.architecture in ARCHITECTURES:
            with torch.inference_mode():
                features = logmel(torch.from_numpy(audio.copy()).unsqueeze(0))
                return ((features - torch.from_numpy(self.mean)) / torch.from_numpy(self.std)).unsqueeze(1)
        # Exact match with notebook: librosa.feature.mfcc(center=False, etc.)
        mfcc = librosa.feature.mfcc(y=audio, sr=self.sample_rate,
                                     **self.mfcc_config).astype(np.float32)
        normalised = (mfcc - self.mean[0]) / self.std[0]
        return torch.from_numpy(normalised.copy()).unsqueeze(0).unsqueeze(0)

    def predict(self, audio):
        start = perf_counter()
        features = self.preprocess(audio)
        with torch.inference_mode():
            logits = self.net(features)
            probs = torch.softmax(logits, dim=1)[0].numpy()
        idx = int(np.argmax(probs))
        confidence = float(probs[idx]); label = self.labels[idx]
        accepted = label in COMMANDS and confidence >= self.threshold
        return {
            'command': label,
            'architecture': self.architecture,
            'confidence': round(confidence, 6),
            'accepted': bool(accepted),
            'reason': ('accepted (configured threshold)' if accepted
                       else 'rejected: low confidence or non-command'),
            'threshold': self.threshold,
            'probabilities': {label: round(float(value), 6) for label, value
                              in zip(self.labels, probs)},
            'latency_ms': round((perf_counter()-start)*1000, 2),
            'note': 'Development prototype. No automatic action is guaranteed safe.'
        }
