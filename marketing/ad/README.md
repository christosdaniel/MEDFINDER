# MedFinder motion ad

Two 27-second vertical videos (1080×1920, 30 fps) for WhatsApp Status, TikTok and Reels. Captions are burned in, so they work muted.

- `MedFinder-ad-coming-soon.mp4`: ends with "Coming soon to Android".
- `MedFinder-ad-download.mp4`: ends with "Download for Android".

The screens are real app screens with demo data. The music is synthesized by `source/music.py`.

To rebuild (needs Node, Playwright's Chromium, Python with numpy, and ffmpeg):

```bash
cd marketing/ad/source
python3 music.py music.wav 27
node render.cjs "$PWD" soon ../MedFinder-ad-coming-soon.mp4
node render.cjs "$PWD" download ../MedFinder-ad-download.mp4
```

`capture.cjs` re-captures the screens from a local API (with demo data) and Expo web app.
