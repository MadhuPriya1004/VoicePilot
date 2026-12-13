"""Train three audio models on the official Speech Commands v2 split."""
import argparse
import copy
import csv
import hashlib
import json
import random
import shutil
import tarfile
import urllib.request
from pathlib import Path

import numpy as np
import soundfile as sf
import torch
from torch import nn
from torch.utils.data import Dataset, DataLoader
from sklearn.metrics import accuracy_score, f1_score, confusion_matrix, classification_report
from backend.recurrent import LABELS, CONFIG, ARCHITECTURES, SequenceKWS, logmel

URL = 'https://storage.googleapis.com/download.tensorflow.org/data/speech_commands_v0.02.tar.gz'
SHA256 = 'af14739ee7dc311471de98f5f9d2c9191b18aedfe957f4a6ff791c709868ff58'
SEED = 42


def seed_all(seed):
    random.seed(seed); np.random.seed(seed); torch.manual_seed(seed)
    torch.cuda.manual_seed_all(seed)
    torch.backends.cudnn.deterministic = True
    torch.backends.cudnn.benchmark = False


def download_data(root):
    root = Path(root)
    if (root/'validation_list.txt').exists() and (root/'testing_list.txt').exists() and (root/'yes').is_dir() and (root/'_background_noise_').is_dir():
        return root
    root.mkdir(parents=True, exist_ok=True)
    archive = root.parent/'speech_commands_v0.02.tar.gz'
    if not archive.exists():
        urllib.request.urlretrieve(URL, archive)
    with archive.open('rb') as f:
        digest = hashlib.file_digest(f, 'sha256').hexdigest()
    if digest != SHA256:
        raise RuntimeError('Dataset checksum mismatch; delete archive and download again.')
    with tarfile.open(archive) as tar:
        tar.extractall(root, filter='data')
    return root


def read_wave(path):
    y, sr = sf.read(path, dtype='float32', always_2d=True)
    if sr != 16000:
        raise ValueError(f'Unexpected sample rate: {path}')
    y = y.mean(axis=1)[:16000]
    return np.pad(y, (0, 16000-len(y))).astype('float32')


def build_splits(root, cap, seed):
    val = set((root/'validation_list.txt').read_text().splitlines())
    test = set((root/'testing_list.txt').read_text().splitlines())
    assert not val & test
    groups = {s: [[] for _ in LABELS] for s in ('train', 'validation', 'test')}
    speakers = {s: set() for s in groups}
    for p in sorted(root.glob('*/*.wav')):
        if p.parent.name.startswith('_'): continue
        rel = p.relative_to(root).as_posix()
        split = 'validation' if rel in val else 'test' if rel in test else 'train'
        label = p.parent.name if p.parent.name in LABELS[:6] else 'unknown'
        groups[split][LABELS.index(label)].append(p)
        speakers[split].add(p.name.split('_nohash_')[0])
    assert not (speakers['train'] & speakers['validation'] or speakers['train'] & speakers['test'] or speakers['validation'] & speakers['test']), 'Speaker overlap'
    noise = sorted((root/'_background_noise_').glob('*.wav'))
    if len(noise) < 3: raise RuntimeError('Missing official background noise files')
    noises = {'train': noise[:-2], 'validation': noise[-2:-1], 'test': noise[-1:]}
    entries = {}; counts = {}
    for k, split in enumerate(groups):
        rng = random.Random(seed+k)
        buckets = groups[split]
        n = min(len(b) for b in buckets[:6])
        if cap: n = min(n, cap if split == 'train' else max(10, cap//4))
        if n < 1: raise RuntimeError(f'Empty class in {split}')
        rows = []
        for i in range(7):
            bucket = buckets[i]
            rows.extend((p, i) for p in rng.sample(bucket, min(len(bucket), n)))
        rows.extend((None, 7) for _ in range(n))
        rng.shuffle(rows)
        entries[split] = rows
        counts[split] = {label: sum(y == i for _, y in rows) for i, label in enumerate(LABELS)}
    return entries, noises, counts


class Clips(Dataset):
    def __init__(self, rows, noise_paths, seed, augment=False, noisy=False):
        self.rows = rows; self.seed = seed; self.augment = augment; self.noisy = noisy
        self.noise = [sf.read(p, dtype='float32', always_2d=True)[0].mean(axis=1) for p in noise_paths]
        self.epoch = 0

    def __len__(self): return len(self.rows)

    def background(self, rng):
        y = self.noise[int(rng.integers(len(self.noise)))]; start = int(rng.integers(max(1, len(y)-16000+1)))
        clip = y[start:start+16000]; return np.pad(clip, (0, 16000-len(clip)))

    def __getitem__(self, i):
        rng = np.random.default_rng(self.seed + i + self.epoch*1000003)
        path, label = self.rows[i]
        if path is None:
            wave = self.background(rng) * rng.uniform(0.005, 0.15) if i % 2 else np.zeros(16000, np.float32)
        else:
            wave = read_wave(path)
            if self.augment:
                shift = int(rng.integers(-1600, 1601)); wave = np.roll(wave, shift)
                if shift > 0: wave[:shift] = 0
                elif shift < 0: wave[shift:] = 0
                wave *= rng.uniform(0.65, 1.25)
            if self.noisy or (self.augment and rng.random() < 0.65):
                noise = self.background(rng)
                snr = 10 if self.noisy else rng.uniform(5, 25)
                rms = lambda a: np.sqrt(np.mean(a*a)+1e-10)
                wave = wave + noise * (rms(wave)/rms(noise)) * 10**(-snr/20)
        return torch.tensor(np.clip(wave, -1, 1), dtype=torch.float32), label


def loader(ds, batch, shuffle=False):
    return DataLoader(ds, batch_size=batch, shuffle=shuffle, num_workers=0,
                      generator=torch.Generator().manual_seed(SEED))


def stats(ds, device, batch):
    total = torch.zeros(64, dtype=torch.float64, device=device); sq = total.clone(); n = 0
    for waves, _ in loader(ds, batch):
        f = logmel(waves.to(device)).double(); total += f.sum((0,2)); sq += f.square().sum((0,2)); n += f.shape[0]*f.shape[2]
    mean = total/n; std = (sq/n-mean.square()).clamp_min(1e-8).sqrt()
    return mean.float()[None,:,None], std.float()[None,:,None]


def features(waves, mu, sd, augment=False):
    x = (logmel(waves)-mu)/sd
    if augment:
        for axis, width in [(1, 8), (2, 12)]:
            w = random.randint(0,width); start = random.randint(0,x.shape[axis]-w)
            if axis == 1: x[:,start:start+w,:] = 0
            else: x[:,:,start:start+w] = 0
    return x.unsqueeze(1)


@torch.inference_mode()
def evaluate(net, ds, mu, sd, device, batch):
    net.eval(); ys=[]; ps=[]; losses=[]
    for wave, y in loader(ds,batch):
        logits = net(features(wave.to(device), mu, sd)); ys.extend(y.tolist())
        ps.append(logits.softmax(1).cpu().numpy()); losses.append(nn.functional.cross_entropy(logits,y.to(device),reduction='sum').item())
    y = np.asarray(ys); p=np.concatenate(ps); pred=p.argmax(1)
    return {'accuracy':float(accuracy_score(y,pred)), 'macro_f1':float(f1_score(y,pred,labels=list(range(8)),average='macro',zero_division=0)), 'loss':sum(losses)/len(y), 'n':len(y)}, y,p


def write_csv(path, rows):
    with path.open('w',newline='') as f:
        w=csv.DictWriter(f,fieldnames=list(rows[0])); w.writeheader(); w.writerows(rows)


def run(data, output, epochs=40, batch=64, cap=0, seed=SEED):
    seed_all(seed); torch.set_num_threads(2)
    device=torch.device('cuda' if torch.cuda.is_available() else 'cpu'); print('Device:',device,flush=True)
    root=download_data(data); output=Path(output); output.mkdir(parents=True,exist_ok=True)
    rows,noises,counts=build_splits(root,cap,seed)
    print('Split counts:',counts,flush=True)
    ds={s: Clips(rows[s],noises[s],seed+100000*k) for k,s in enumerate(rows)}
    train=Clips(rows['train'],noises['train'],seed,augment=True)
    mu,sd=stats(ds['train'],device,batch)
    comparison=[]; histories=[]; best=None
    for name in ARCHITECTURES:
        seed_all(seed); net=SequenceKWS(name).to(device)
        opt=torch.optim.AdamW(net.parameters(),lr=0.001,weight_decay=0.01)
        scheduler=torch.optim.lr_scheduler.ReduceLROnPlateau(opt,mode='max',factor=0.5,patience=2)
        best_score=-1; stale=0; dl=loader(train,batch,True)
        for epoch in range(1,epochs+1):
            train.epoch=epoch; net.train(); loss_sum=0
            for wave,y in dl:
                wave,y=wave.to(device),y.to(device); opt.zero_grad(set_to_none=True)
                loss=nn.functional.cross_entropy(net(features(wave,mu,sd,True)),y,label_smoothing=0.03)
                loss.backward(); nn.utils.clip_grad_norm_(net.parameters(),5); opt.step(); loss_sum+=loss.item()*len(y)
            metric,_,_=evaluate(net,ds['validation'],mu,sd,device,batch)
            score=metric['macro_f1']; scheduler.step(score)
            row={'model':name,'epoch':epoch,'train_loss':loss_sum/len(train),'val_loss':metric['loss'],'val_accuracy':metric['accuracy'],'val_macro_f1':score}
            histories.append(row); print(row,flush=True)
            if score>best_score+1e-5:
                best_score=score; state=copy.deepcopy(net.state_dict()); chosen_epoch=epoch; stale=0
            else: stale+=1
            if stale>=7: break
        net.load_state_dict(state); metric,_,_=evaluate(net,ds['validation'],mu,sd,device,batch)
        comparison.append({'model':name,'best_epoch':chosen_epoch,'parameters':sum(p.numel() for p in net.parameters()),**metric})
        if best is None or metric['macro_f1']>best[0]: best=(metric['macro_f1'],name,{k:v.detach().cpu() for k,v in state.items()})
    write_csv(output/'validation_comparison.csv',comparison); write_csv(output/'training_history.csv',histories)
    _,name,state=best; net=SequenceKWS(name).to(device); net.load_state_dict(state)
    _,y,p=evaluate(net,ds['validation'],mu,sd,device,batch)
    pred=p.argmax(1); conf=p.max(1); neg=y>=6; pos=~neg; thresholds=[]
    for t in np.linspace(0,1,101):
        acc=(pred<6)&(conf>=t)
        thresholds.append({'threshold':round(float(t),2),'negative_false_accept_rate':float((acc&neg).sum()/neg.sum()),'correct_command_accept_rate':float((acc&pos&(pred==y)).sum()/pos.sum())})
    eligible=[r for r in thresholds if r['negative_false_accept_rate']<=0.05]
    selected=max(eligible,key=lambda r:(r['correct_command_accept_rate'],r['threshold'])) if eligible else {'threshold':1.0}
    threshold=selected['threshold']; write_csv(output/'validation_thresholds.csv',thresholds)
    # The held-out test set is opened for evaluation only after selection and threshold fitting.
    clean,y,p=evaluate(net,ds['test'],mu,sd,device,batch)
    noisy,_,_=evaluate(net,Clips(rows['test'],noises['test'],seed+200000,noisy=True),mu,sd,device,batch)
    pred=p.argmax(1); accepted=(pred<6)&(p.max(1)>=threshold); neg=y>=6; pos=~neg
    results={'selected_model':name,'threshold':threshold,'seed':seed,'cap':cap,'split_counts':counts,'clean_test':clean,'noisy_test_10db':noisy,'test_negative_false_accept_rate':float((accepted&neg).sum()/neg.sum()),'test_correct_command_accept_rate':float((accepted&pos&(pred==y)).sum()/pos.sum()),'classification_report':classification_report(y,pred,labels=list(range(8)),target_names=LABELS,output_dict=True,zero_division=0),'confusion_matrix':confusion_matrix(y,pred,labels=list(range(8))).tolist(),'torch_version':str(torch.__version__)}
    checkpoint={'architecture':name,'model_state_dict':state,'labels':LABELS,'mean':mu.cpu(),'std':sd.cpu(),'sample_rate':16000,'n_samples':16000,'feature_config':CONFIG,'threshold':threshold,'seed':seed}
    torch.save(checkpoint,output/'voicepilot_recurrent_best.pt')
    (output/'config.json').write_text(json.dumps({k:v for k,v in checkpoint.items() if k not in ('model_state_dict','mean','std')},indent=2))
    (output/'labels.json').write_text(json.dumps(LABELS,indent=2)); (output/'test_metrics.json').write_text(json.dumps(results,indent=2))
    # Independent CPU reference from the trained model, not the Flask predictor.
    net=SequenceKWS(name).cpu().eval(); net.load_state_dict(state); mu,sd=mu.cpu(),sd.cpu()
    parity=[]; private=output/'parity_audio'; private.mkdir(exist_ok=True)
    for label in [0,2,4]:
        path=next(p for p,y in rows['test'] if y==label); wave=read_wave(path)
        filename=f'{LABELS[label]}.wav'; sf.write(private/filename,wave,16000,subtype='FLOAT')
        with torch.inference_mode(): prob=net(features(torch.tensor(wave)[None],mu,sd)).softmax(1)[0].tolist()
        parity.append({'file':filename,'source':path.relative_to(root).as_posix(),'expected':LABELS[label],'probabilities':dict(zip(LABELS,prob))})
    (output/'parity_reference.json').write_text(json.dumps(parity,indent=2))
    print(json.dumps(results,indent=2)); return results


if __name__=='__main__':
    p=argparse.ArgumentParser(); p.add_argument('--data',default='data/speech_commands_v0.02'); p.add_argument('--output',default='artifacts'); p.add_argument('--epochs',type=int,default=40); p.add_argument('--batch',type=int,default=64); p.add_argument('--cap',type=int,default=0); p.add_argument('--seed',type=int,default=SEED); a=p.parse_args(); run(a.data,a.output,a.epochs,a.batch,a.cap,a.seed)
