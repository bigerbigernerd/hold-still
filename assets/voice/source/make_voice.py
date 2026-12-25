"""Make the technologist's voice lines for Hold Still.

Two steps, because the speech check runs in a different environment:
  python make_voice.py takes WORK          synthesise several takes of every line as WAV
  python check_words.py WORK WORK/takes.json WORK/takes/*.wav   read every take back
  python make_voice.py build WORK OUTDIR   pick a take, master it, encode Opus, write lines.json

WORK must hold model/kokoro-v1.0.onnx and model/voices.npz, made by export_onnx.py.
"""
import json, re, sys
from pathlib import Path
import numpy as np, pyloudnorm, soundfile as sf
from scipy.ndimage import minimum_filter1d, uniform_filter1d
from scipy.signal import butter, resample_poly, sosfiltfilt

SR = 24000
VOICE = "af_heart"
TARGET_LUFS = -18.0
CEILING_DBTP = -2.5          # before the codec; the decoded files are measured again
LEAD_MS, TAIL_MS = 40, 120   # silence kept before and after the words

# id, sentences, pause after each sentence except the last (ms), silence the app should leave afterwards (ms), use
LINES = [
    ("welcome", ["Hello, and welcome.", "This is a rehearsal of one part of a body scan: holding your breath.", "Breathe whenever you need to."], [450, 550], 800, "start"),
    ("breathe_normal_intro", ["I am going to ask you to breathe normally for a moment."], [], 600, "positioning"),
    ("knocking", ["You will hear loud knocking.", "That is only the scanner."], [350], 700, "before the scan"),
    ("breathe_in", ["Breathe in."], [], 2500, "count"),
    ("breathe_out", ["Breathe out."], [], 2700, "count"),
    ("breathe_in_hold", ["Breathe in again.", "And hold."], [1900], 0, "count"),
    ("keep_holding", ["Keep holding.", "You are doing fine."], [350], 0, "optional, during the scan"),
    ("breathe_normally", ["Breathe normally."], [], 1200, "after the scan"),
    ("once_more", ["Let us try that once more."], [], 800, "second try"),
    ("the_end", ["That is the end.", "Thank you."], [350], 0, "end"),
    ("comment_look", ["Here is your picture.", "Take a look."], [350], 0, "comment"),
    ("comment_moved", ["Where your chest moved, the picture shows it."], [], 0, "comment"),
    ("comment_practice", ["There is no pass or fail here.", "This is just practice."], [350], 0, "comment"),
    ("comment_compare", ["Here are your two pictures, side by side."], [], 0, "comment, after the second try"),
    ("no_chest", ["I cannot see your chest."], [], 0, "camera hint"),
    ("sit_back", ["Please sit back a little."], [], 0, "camera hint"),
    ("low_light", ["There is not enough light."], [], 0, "camera hint"),
    ("no_talking", ["Please try not to talk for now."], [], 0, "camera hint"),
    # The same moments in the words that src/core/session.js puts on the screen
    ("position", ["Sit back and breathe normally.", "I am finding your chest."], [350], 600, "positioning, session wording"),
    ("ready", ["Good.", "We can start when you are ready."], [300], 0, "ready, session wording"),
    ("take_breath_in", ["Take a breath in."], [], 2300, "count, session wording"),
    ("and_breathe_out", ["And breathe out."], [], 2300, "count, session wording"),
    ("hold_now", ["Now hold your breath and keep still."], [], 0, "count, session wording"),
    ("relax", ["You can breathe normally."], [], 1200, "after the scan, session wording"),
]
# Kokoro is weak on two-word utterances, so each sentence is spoken inside a longer passage and cut out.
BEFORE = ["Please get comfortable.", "We will take this slowly."]
AFTER = ["Good, let us carry on.", "There is no hurry at all."]
TAKES = [(s, c) for s in (0.78, 0.84, 0.68) for c in (0, 1)]


def cut_sentences(kokoro, sentences, speed):
    """Synthesise the passage and return one trimmed clip per sentence, cut in the silence after each full stop."""
    audio, _, timing = kokoro.create_timed(" ".join(sentences), voice=VOICE, speed=speed, lang="en-us",
                                           sentence_pause=0.45, clause_pause=0.0)
    ends = [t.end for t in timing if t.phoneme == "."]
    assert len(ends) == len(sentences), (len(ends), sentences)
    # frame level
    n = SR // 100
    level = np.sqrt((audio[: len(audio) // n * n].reshape(-1, n) ** 2).mean(1))
    quiet = level < np.percentile(level, 95) * 10 ** (-42 / 20)
    cuts = [0]
    for e in ends[:-1]:                     # middle of the quiet run nearest the full stop
        at = int(e * 100)
        near = min((i for i in range(max(0, at - 40), min(len(quiet), at + 40)) if quiet[i]), key=lambda i: abs(i - at))
        a = b = near
        while a > 0 and quiet[a - 1]: a -= 1
        while b + 1 < len(quiet) and quiet[b + 1]: b += 1
        cuts.append((a + b + 1) // 2 * n)
    cuts.append(len(audio))
    return [trim(audio[a:b]) for a, b in zip(cuts, cuts[1:])]


def trim(x):
    n = SR // 200                           # 5 ms frames
    level = np.sqrt((x[: len(x) // n * n].reshape(-1, n) ** 2).mean(1))
    idx = np.flatnonzero(level > np.percentile(level, 95) * 10 ** (-45 / 20))
    a = max(0, idx[0] * n - int(0.025 * SR))
    b = min(len(x), (idx[-1] + 1) * n + int(0.060 * SR))
    return fade(x[a:b].astype(np.float64), 8, 40)


def fade(x, a_ms, b_ms):
    x = x.copy(); a, b = int(a_ms * SR / 1000), int(b_ms * SR / 1000)
    x[:a] *= np.sin(np.linspace(0, np.pi / 2, a)) ** 2
    x[-b:] *= np.cos(np.linspace(0, np.pi / 2, b)) ** 2
    return x


def loudness(x):
    return pyloudnorm.Meter(SR, block_size=0.2).integrated_loudness(x)


def true_peak_db(x):
    return 20 * np.log10(np.abs(resample_poly(x, 4, 1)).max() + 1e-12)


def limit(x, ceiling_db):
    """Look-ahead peak limiter: 5 ms window minimum, then a moving average, so gain never steps."""
    c = 10 ** (ceiling_db / 20); w = int(0.005 * SR) | 1
    over = np.maximum(np.abs(x), np.abs(resample_poly(x, 4, 1)).reshape(-1, 4).max(1))
    g = np.minimum(1, c / np.maximum(over, 1e-9))
    return x * uniform_filter1d(minimum_filter1d(g, w), w)


def assemble(clips, pauses):
    out = [np.zeros(int(LEAD_MS * SR / 1000))]; marks = []; pos = len(out[0])
    for i, c in enumerate(clips):
        marks.append((pos, pos + len(c))); out.append(c); pos += len(c)
        gap = np.zeros(int((pauses[i] if i < len(clips) - 1 else TAIL_MS) * SR / 1000)); out.append(gap); pos += len(gap)
    x = sosfiltfilt(butter(2, 70, btype="high", fs=SR, output="sos"), np.concatenate(out))
    for _ in range(3):                      # limiting costs a little loudness, so repeat
        x = limit(x * 10 ** ((TARGET_LUFS - loudness(x)) / 20), CEILING_DBTP)
    return fade(x, 5, 20), marks


def encode_opus(x, path):
    import av
    y = resample_poly(x, 2, 1).astype(np.float32)
    with av.open(str(path), "w", format="ogg") as f:
        s = f.add_stream("libopus", rate=48000); s.cctx.bit_rate = 40000; s.cctx.layout = "mono"
        s.cctx.options = {"application": "audio", "vbr": "on"}
        frame = av.AudioFrame.from_ndarray(y[None, :], format="flt", layout="mono"); frame.sample_rate = 48000
        for p in s.encode(frame): f.mux(p)
        for p in s.encode(None): f.mux(p)


def takes(work):
    import onnxruntime as ort
    from kokoro_onnx import Kokoro
    o = ort.SessionOptions(); o.intra_op_num_threads = 4; o.add_session_config_entry("session.intra_op.allow_spinning", "0")
    session = ort.InferenceSession(str(work / "model/kokoro-v1.0.onnx"), o, providers=["CPUExecutionProvider"])
    k = Kokoro.from_session(session, str(work / "model/voices.npz"))
    (work / "takes").mkdir(exist_ok=True)
    for lid, sents, pauses, _, _ in LINES:
        for n, (speed, ctx) in enumerate(TAKES):
            if (work / f"takes/{lid}.{n}.json").exists(): continue
            before, after = (BEFORE, AFTER) if ctx else (BEFORE[1:], AFTER[:1])
            clips = cut_sentences(k, before + sents + after, speed)[len(before): len(before) + len(sents)]
            x, marks = assemble(clips, pauses)
            sf.write(work / f"takes/{lid}.{n}.wav", x, SR)
            json.dump(marks, open(work / f"takes/{lid}.{n}.json", "w"))


def words(t): return re.sub(r"[^a-z ]", "", t.lower().replace("-", " ")).split()


def pick(work, lid, sents, heard):
    """Among the takes a speech recogniser read back word for word, keep the one nearest 150 words a minute."""
    best = None
    for n in range(len(TAKES)):
        marks = json.load(open(work / f"takes/{lid}.{n}.json"))
        ok = words(heard[f"{lid}.{n}.wav"]) == words(" ".join(sents))
        wpm = len(words(" ".join(sents))) / (sum(b - a for a, b in marks) / SR) * 60
        score = (not ok, abs(wpm - 150))
        if best is None or score < best[0]: best = (score, n, marks, wpm, ok)
    return best[1:]


def build(work, out):
    import av
    heard = json.load(open(work / "takes.json")); rows = []
    for lid, sents, pauses, gap, use in LINES:
        n, marks, wpm, ok = pick(work, lid, sents, heard)
        x, _ = sf.read(work / f"takes/{lid}.{n}.wav"); f = out / f"{lid}.ogg"; encode_opus(x, f)
        with av.open(str(f)) as c:
            y = np.concatenate([fr.to_ndarray().ravel() for fr in c.decode(audio=0)])
        ms = lambda s: round(s / SR * 1000)
        rows.append({"id": lid, "text": " ".join(sents), "file": f.name, "durationMs": ms(len(x)), "gapAfterMs": gap, "use": use,
                     "parts": [{"text": s, "startMs": ms(a), "endMs": ms(b)} for s, (a, b) in zip(sents, marks)]})
        print(f"{lid:22s} take {n} words ok {ok} {wpm:4.0f} wpm {len(x)/SR:5.2f}s decoded {len(y)/48000:5.2f}s {f.stat().st_size:6d} B")
    json.dump({"voice": "Kokoro-82M v1.0, voice af_heart (Apache-2.0)", "sampleRate": 48000, "loudnessLufs": TARGET_LUFS,
               "lines": rows}, open(out / "lines.json", "w"), indent=2)


if __name__ == "__main__":
    work = Path(sys.argv[2])
    takes(work) if sys.argv[1] == "takes" else build(work, Path(sys.argv[3]))
