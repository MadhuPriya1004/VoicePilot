"""Produce actual CPU HTTP parity, invalid-input and unseen recording evidence."""
import argparse
import io
import json
import os
import platform
import statistics
from pathlib import Path
from time import perf_counter
import soundfile as sf


def run(artifacts, unseen):
    artifacts=Path(artifacts).resolve(); unseen=Path(unseen)
    os.environ['VOICEPILOT_MODEL']=str(artifacts/'voicepilot_recurrent_best.pt')
    os.environ.pop('VOICEPILOT_THRESHOLD',None)
    from backend.app import app
    client=app.test_client(); health=client.get('/health').get_json()
    if not health['model_loaded']: raise RuntimeError(health['error'])
    def upload(path):
        start=perf_counter()
        response=client.post('/predict',data={'file':(io.BytesIO(path.read_bytes()),path.name)},content_type='multipart/form-data')
        return response.status_code,response.get_json(),(perf_counter()-start)*1000
    refs=json.loads((artifacts/'parity_reference.json').read_text()); parity=[]
    if any(not (artifacts/'parity_audio'/r['file']).is_file() for r in refs):
        raise FileNotFoundError('Restore artifacts/parity_audio from the original trained export, or run python -m training.prepare_parity first.')
    for item in refs:
        status,out,elapsed=upload(artifacts/'parity_audio'/item['file'])
        if status!=200: raise RuntimeError(out)
        diffs={k:abs(v-out['probabilities'][k]) for k,v in item['probabilities'].items()}
        parity.append({'file':item['file'],'notebook':item['probabilities'],'application':out['probabilities'],'max_abs_difference':max(diffs.values()),'pass':max(diffs.values())<=0.0005,'http_status':status})
    invalid=[]
    for name,blob in [('bad.txt',b'not audio'),('empty.wav',b'')]:
        res=client.post('/predict',data={'file':(io.BytesIO(blob),name)},content_type='multipart/form-data')
        invalid.append({'file':name,'http_status':res.status_code,'response':res.get_json(),'pass':res.status_code==400 and bool(res.get_json().get('error'))})
    # Ground truth is user supplied; files must be independently recorded, not dataset clips.
    manifest=unseen/'manifest.json'; unseen_rows=[]
    if manifest.exists():
        for entry in json.loads(manifest.read_text()):
            status,out,elapsed=upload(unseen/entry['file']); unseen_rows.append({**entry,'http_status':status,'result':out,'request_ms':elapsed})
    path=artifacts/'parity_audio'/refs[0]['file']; upload(path)
    durations=[]
    for _ in range(10):
        code,out,ms=upload(path)
        if code!=200: raise RuntimeError(out)
        durations.append(ms)
    result={'health':health,'parity':parity,'invalid':invalid,'unseen':unseen_rows,'unseen_count':len(unseen_rows),'cpu':platform.processor() or platform.machine(),'platform':platform.platform(),'timing_scope':'warm Flask test-client request, WAV decoding + preprocessing + inference + response; excludes network and browser capture','one_prediction_ms':durations[0],'median_10_ms':statistics.median(durations),'all_parity_pass':all(x['pass'] for x in parity),'all_invalid_pass':all(x['pass'] for x in invalid)}
    (artifacts/'application_evidence.json').write_text(json.dumps(result,indent=2)); print(json.dumps(result,indent=2)); return result


if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--artifacts',default='artifacts');p.add_argument('--unseen',default='local_unseen');a=p.parse_args();r=run(a.artifacts,a.unseen);raise SystemExit(0 if r['all_parity_pass'] and r['all_invalid_pass'] else 1)
