# Places voiceover lines at their scene times and mixes them over the music (ducked).
import numpy as np, wave, sys
SR = 44100
def read(p):
    with wave.open(p) as w: return np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768
vo, music = read(sys.argv[1]), read(sys.argv[2]); end = sys.argv[3]; out = sys.argv[4]
# (start, end) of each line inside vo.wav, from silence detection, and where it goes in the ad.
LINES = [(0.00, 3.43, 0.4), (4.95, 8.05, 4.2), (9.74, 11.70, 7.6), (13.23, 16.16, 10.4), (17.84, 20.41, 14.2),
         (21.94, 24.15, 17.6), (25.84, 26.94, 20.2), (28.45, 31.92, 22.0), (33.58, 36.36, 26.4)]
LINES.append((37.88, 39.10, 29.4) if end == 'soon' else (40.76, 42.40, 29.4))
voice = np.zeros_like(music); duck = np.zeros_like(music)
for a, b, at in LINES:
    seg = vo[int((a - 0.05) * SR):int((b + 0.1) * SR)]; i = int(at * SR)
    voice[i:i + len(seg)] += seg; duck[max(0, i - 4410):i + len(seg) + 8820] = 1
k = np.ones(8820) / 8820; duck = np.convolve(duck, k, 'same')  # smooth 0.2 s ramps
mix = music * (0.55 - 0.33 * duck) + voice * 1.0
mix *= 10 ** (-1 / 20) / np.max(np.abs(mix))
with wave.open(out, 'wb') as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes((mix * 32767).astype(np.int16).tobytes())
