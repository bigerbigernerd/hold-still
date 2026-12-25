"""Export the official hexgrad/Kokoro-82M weights to ONNX with the kokoro package's own KModelForONNX."""
import sys, types, zipfile, json
import numpy as np, torch
# kokoro/__init__ pulls in the text pipeline (misaki, spacy). Only the model class is needed here.
import importlib.util, pathlib
root = pathlib.Path(importlib.util.find_spec('kokoro').submodule_search_locations[0])
pkg = types.ModuleType('kokoro'); pkg.__path__ = [str(root)]; sys.modules['kokoro'] = pkg
from kokoro.model import KModel, KModelForONNX
W = pathlib.Path(sys.argv[1]); torch.set_num_threads(4)
m = KModel(repo_id='hexgrad/Kokoro-82M', config=str(W/'hexgrad/config.json'), model=str(W/'hexgrad/kokoro-v1_0.pth'), disable_complex=True).eval()
w = KModelForONNX(m).eval()
v = torch.load(W/'hexgrad/voices/af_heart.pt', weights_only=True, map_location='cpu')
ids = torch.randint(1, 100, (1, 48)); ids[0,0]=0; ids[0,-1]=0
args = (ids, v[47], torch.tensor([1.0]))
out = str(W/'model/kokoro-v1.0.onnx')
kw = dict(input_names=['input_ids','style','speed'], output_names=['waveform','duration'], opset_version=17,
  dynamic_axes={'input_ids':{1:'n'}, 'waveform':{0:'samples'}, 'duration':{0:'n'}}, dynamo=False, do_constant_folding=True)
with torch.no_grad(): torch.onnx.export(w, args, out, **kw)
np.savez(W/'model/voices.npz', **{p.stem: torch.load(p, weights_only=True, map_location='cpu').numpy() for p in (W/'hexgrad/voices').glob('*.pt')})
# check the export against the original at another length
import json as J
torch.manual_seed(0); ids2 = torch.randint(1,100,(1,71)); ids2[0,0]=0; ids2[0,-1]=0
with torch.no_grad(): a,d = w(ids2, v[70], torch.tensor([0.9]))
np.savez(W/'model/ref.npz', ids=ids2.numpy(), style=v[70].numpy(), speed=np.array([0.9],np.float32), a=a.numpy(), d=d.numpy())
