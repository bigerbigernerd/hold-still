"""Read WAV files back with openai/whisper-small.en.  usage: check_words.py WORK OUT.json FILES...   (model files in WORK/whisper)"""
import sys, json, os, numpy as np, soundfile as sf, torch
from scipy.signal import resample_poly
from transformers import WhisperForConditionalGeneration, WhisperProcessor
torch.set_num_threads(4)
W,out,*files=sys.argv[1:]
p=WhisperProcessor.from_pretrained(W+'/whisper'); m=WhisperForConditionalGeneration.from_pretrained(W+'/whisper').eval()
r={}
for i in range(0,len(files),16):
    b=files[i:i+16]; xs=[]
    for f in b:
        x,sr=sf.read(f,dtype='float32'); x=np.pad(x if x.ndim==1 else x.mean(1),(sr//4,sr//4)); from math import gcd; g=gcd(16000,sr); xs.append(resample_poly(x,16000//g,sr//g))
    f=p(xs,sampling_rate=16000,return_tensors='pt').input_features
    with torch.no_grad(): ids=m.generate(f,max_new_tokens=80)
    for n,t in zip(b,p.batch_decode(ids,skip_special_tokens=True)): r[os.path.basename(n)]=t.strip()
json.dump(r,open(out,'w'),indent=1)
