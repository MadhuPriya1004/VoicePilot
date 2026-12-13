"""One-time installer for Apache-2.0 offline Vosk English model (~40MB download)."""
from pathlib import Path
import shutil, zipfile, tempfile, urllib.request

HERE=Path(__file__).resolve().parent
SOURCE='https://alphacephei.com/vosk/models/vosk-model-small-en-us-0.15.zip'
DEST=HERE/'vosk-model-small-en-us-0.15'
if (DEST/'am').is_dir() and (DEST/'conf').is_dir():
    print('Offline phrase model already installed.')
else:
    print('Downloading offline English phrase model (~40 MB) from the Vosk website...')
    with tempfile.TemporaryDirectory() as tmp:
        archive=Path(tmp)/'model.zip'
        urllib.request.urlretrieve(SOURCE,archive)
        print('Checking and extracting the downloaded model...')
        with zipfile.ZipFile(archive) as z:
            if sum(i.file_size for i in z.infolist()) > 250*1024*1024:
                raise ValueError('Downloaded model archive is unexpectedly large')
            for item in z.infolist():
                parts=Path(item.filename).parts
                if not parts or parts[0]!='vosk-model-small-en-us-0.15' or '..' in parts or item.is_dir() and item.filename.startswith('/'):
                    raise ValueError('Unexpected model ZIP structure')
                target=(HERE/item.filename).resolve()
                if HERE.resolve() not in target.parents:
                    raise ValueError('Unsafe model ZIP path')
            z.extractall(HERE)
    if not (DEST/'am').is_dir():
        raise RuntimeError('Model ZIP did not include expected files')
    print('Offline phrase model installed successfully.')
print('Restart VoicePilot Windows server, then choose Offline phrases mode in Chrome.')
