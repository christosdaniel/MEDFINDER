# MedFinder motion ad

Vertical videos (1080×1920, 30 fps) for WhatsApp Status, TikTok and Reels. Captions are burned in, so they work muted.

- `MedFinder-ad-coming-soon.mp4`: ends with "Coming soon to Android".
- `MedFinder-ad-download.mp4`: ends with "Download for Android".
- `MedFinder-ad-voiceover-coming-soon.mp4` and `MedFinder-ad-voiceover-download.mp4`: 32-second versions with a voiceover story. Ama, a mother whose son Kofi has a fever, finds Coartem on MedFinder while a narrator explains each step. Voices: Ezinne (Ama) and Abeo (narrator), Nigerian-English AI voices from TTSForFree; no Ghanaian voices were available.

The 27-second versions have music only.

The screens are real app screens with demo data. The music is synthesized by `source/music.py`.

To rebuild (needs Node, Playwright's Chromium, Python with numpy, and ffmpeg):

```bash
cd marketing/ad/source
python3 music.py music.wav 27
node render.cjs "$PWD" soon ../MedFinder-ad-coming-soon.mp4
node render.cjs "$PWD" download ../MedFinder-ad-download.mp4
```

The voiceover versions use the 32-second timeline in `ad.html`; for the 27-second ones, use the previous commit's `ad.html`. To rebuild them:

```bash
python3 music.py music32.wav 32
python3 voice_mix.py vo.wav music32.wav soon mix-soon.wav
AUDIO=mix-soon.wav node render.cjs "$PWD" soon ../MedFinder-ad-voiceover-coming-soon.mp4
```

`voice_mix.py` holds the cut points of each line in `vo.wav` and where it plays in the ad.

`capture.cjs` re-captures the screens from a local API (with demo data) and Expo web app.
