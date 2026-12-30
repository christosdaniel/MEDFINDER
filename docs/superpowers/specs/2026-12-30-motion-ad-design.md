# MedFinder motion ad — design (short)

**Intent:** get patients in Ghana to try MedFinder: find a medicine near them, compare prices, order for pickup or delivery.

**Approved design**
- 20–30 s vertical video (1080×1920, 9:16) for WhatsApp Status, TikTok, Instagram/Facebook Reels. Works muted: burned-in captions.
- Story:
  1. Problem (3 s): pharmacy after pharmacy, "We don't have it."
  2. Turn (2 s): MedFinder logo, "Find it before you leave home."
  3. App (~15 s): real screens on a phone — search Amlodipine, nearby pharmacies with prices and distances, order, "Order accepted" on the lock screen. Captions: Search · Compare prices · Order · Get notified.
  4. Extras (4 s): insured prices, prescription upload.
  5. Close (3 s): "MedFinder — medicine near you, at the right price."
- Upbeat Afrobeats-style music; no voiceover in this version.

**Calls made by the builder** (user didn't choose): two endings rendered, "Coming soon to Android" and "Download for Android"; music synthesized locally (no music downloads from this session).

**Approaches considered:** animated real app screens rendered locally (chosen: accurate, free, brand-exact); AI-generated video (invents app screens, costs credits; possible later for live-action shots).

**How:** real screens captured from the app with demo data; an HTML/CSS timeline at 30 fps stepped frame by frame in Playwright; ffmpeg joins frames and music into MP4 (H.264 + AAC).

**Non-goals:** Twi version, voiceover, pharmacy-facing ad (later).
