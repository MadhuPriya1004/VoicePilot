import tempfile
import unittest
from pathlib import Path
import numpy as np
import torch
from backend.recurrent import ARCHITECTURES, CONFIG, LABELS, SequenceKWS, logmel
from backend.model import VoicePilotPredictor

class RecurrentTests(unittest.TestCase):
    def test_models_export_reload_and_probability_parity(self):
        torch.set_num_threads(2); torch.manual_seed(42)
        wave=torch.randn(1,16000)*0.02
        x=logmel(wave)
        self.assertEqual(tuple(x.shape),(1,64,98))
        for architecture in ARCHITECTURES:
            with self.subTest(model=architecture), tempfile.TemporaryDirectory() as tmp:
                net=SequenceKWS(architecture).eval()
                mean=torch.zeros(1,64,1); std=torch.ones(1,64,1)
                path=Path(tmp)/'fixture.pt'
                torch.save({'architecture':architecture,'model_state_dict':net.state_dict(),'labels':LABELS,'mean':mean,'std':std,'sample_rate':16000,'n_samples':16000,'feature_config':CONFIG,'threshold':0.8},path)
                predictor=VoicePilotPredictor(path)
                with torch.inference_mode(): expected=net(x.unsqueeze(1)).softmax(1)[0].numpy()
                result=predictor.predict(wave[0].numpy())
                np.testing.assert_allclose(list(result['probabilities'].values()),expected,atol=1e-6)
                self.assertEqual(result['architecture'],architecture)
                with self.assertRaises(ValueError): predictor.predict(np.array([np.nan]))

if __name__=='__main__': unittest.main()
