# Afrobeats-style bed for the ad: 112 BPM, kick / clap / shaker / log-drum bass / marimba chords.
import numpy as np, wave, sys
SR = 44100; BPM = 112; DUR = float(sys.argv[2]) if len(sys.argv) > 2 else 27.0
beat = 60 / BPM; n = int(SR * DUR); mix = np.zeros(n)
rng = np.random.default_rng(7)
def add(sig, t, gain=1.0):
    i = int(t * SR)
    if i >= n: return
    seg = sig[: n - i]; mix[i:i + len(seg)] += seg * gain
def env(length, attack=0.002, decay=0.2):
    t = np.arange(int(length * SR)) / SR
    return np.minimum(t / attack, 1) * np.exp(-t / decay)
def kick():
    t = np.arange(int(0.35 * SR)) / SR
    f = 50 + 110 * np.exp(-t * 30)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 9)
def clap():
    t = np.arange(int(0.25 * SR)) / SR
    noise = rng.standard_normal(len(t))
    noise = noise - np.concatenate([[0], noise[:-1]]) * 0.6  # brighter
    bursts = sum(np.exp(-np.maximum(t - d, 0) * 60) * (t >= d) for d in (0, 0.012, 0.024))
    return noise * bursts * 0.35 + noise * np.exp(-t * 18) * 0.25
def shaker(acc):
    t = np.arange(int(0.07 * SR)) / SR
    s = rng.standard_normal(len(t)); s = s - np.concatenate([[0], s[:-1]])
    return s * np.minimum(t / 0.008, 1) * np.exp(-t * 55) * (0.16 if acc else 0.08)
def logdrum(freq, length=0.45):
    t = np.arange(int(length * SR)) / SR
    f = freq * (1 + 0.25 * np.exp(-t * 25))  # the "pitch drop" of a log drum
    ph = 2 * np.pi * np.cumsum(f) / SR
    return (np.sin(ph) + 0.35 * np.sin(2 * ph) + 0.15 * np.sin(3 * ph)) * env(length, 0.003, 0.16)
def marimba(freq, length=0.5):
    t = np.arange(int(length * SR)) / SR
    return (np.sin(2 * np.pi * freq * t) + 0.25 * np.sin(2 * np.pi * freq * 4 * t) * np.exp(-t * 30)) * env(length, 0.002, 0.18)
note = lambda m: 440 * 2 ** ((m - 69) / 12)
# Chords: Am - F - C - G (one bar each), marimba stabs on the off-beats.
chords = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]]
bass = [45, 41, 48, 43]
bar = 4 * beat; t = 0.0; b = 0
intro = 2 * bar  # first two bars: no kick, so the "problem" opening feels tense
while t < DUR:
    ch = chords[b % 4]; bs = bass[b % 4]
    for step in range(16):
        st = t + step * beat / 4
        if st >= DUR: break
        add(shaker(step % 4 == 2), st)
        if t >= intro:
            if step in (0, 7, 10): add(kick(), st, 0.9)
            if step in (4, 12): add(clap(), st, 0.8)
            if step in (0, 3, 6, 10, 13): add(logdrum(note(bs if step < 10 else bs + 7)), st, 0.55)
        if step in (2, 6, 10, 14) or (t < intro and step in (0, 8)):
            for k, m in enumerate(ch): add(marimba(note(m + 12)), st + k * 0.008, 0.18)
    t += bar; b += 1
# Fade in/out, normalise to -1.5 dBFS, soft-limit.
fade = int(0.4 * SR); mix[:fade] *= np.linspace(0, 1, fade); mix[-int(1.2 * SR):] *= np.linspace(1, 0, int(1.2 * SR))
mix = np.tanh(mix * 1.2); mix *= 10 ** (-1.5 / 20) / np.max(np.abs(mix))
pcm = (mix * 32767).astype(np.int16)
with wave.open(sys.argv[1], 'wb') as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
print('ok', DUR)
