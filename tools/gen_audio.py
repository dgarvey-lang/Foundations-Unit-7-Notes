import json, re, subprocess, sys, os, soundfile as sf
from kokoro_onnx import Kokoro
narr, outdir = sys.argv[1], sys.argv[2]
os.makedirs(outdir, exist_ok=True)
k = Kokoro('kmodel/kokoro-v1.0.onnx', 'kmodel/voices-v1.0.bin')
def fix(t):  # say the variable "a" as the letter, not the article
    t = re.sub(r"\b(\d)\.(10|11|12)\b", lambda m: m[1] + " point " + {"10": "ten", "11": "eleven", "12": "twelve"}[m[2]], t)  # 7.12 is "seven point twelve"
    return re.sub(r"(?<![A-Za-z'])a(?= times| is the starting| to the| squared| cubed| moves| has to|, times| is \d| x squared| equals| is bigger| c\b)", "ay", t)
for sl in json.load(open(narr)):
    clips = list(enumerate(sl['beats'])) + ([('section', sl['section'])] if sl.get('section') else [])  # end-of-section message
    for i, t in clips:
        out = f"{outdir}/{sl['id']}-{i}.mp3"
        s, sr = k.create(fix(t), voice='af_heart', speed=float(os.environ.get('TTS_SPEED','0.88')), lang='en-us')
        sf.write('tmp.wav', s, sr)
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', 'tmp.wav', '-ac', '1', '-b:a', '48k', out], check=True)
    print(sl['id'], len(sl['beats']), flush=True)
