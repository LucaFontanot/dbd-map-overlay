# Detector v2

## Why
Users report that auto-detect does nothing, misses maps or slows the game (issues #60, #52, #49).

Causes found:
- The detector waited for the loading bar; if it was missed or not recognized, nothing was read.
- Windows cannot be listed on Linux compositors without an EWMH window manager.
- onnxruntime used every core and busy-waited: 1738 ms of CPU per read.
- Name matching dropped every non-Latin letter and every line of three characters or fewer.
- Failures were invisible.

## Decisions
| Topic | Choice | Rejected |
|---|---|---|
| Trigger | The rule the game draws under the map name (~6 ms, no OCR) | Loading bar only; OCR on every tick |
| OCR | PP-OCRv5, 2 threads, no spinning, tight crop | PP-OCRv6 tiny/small: less accurate, no Cyrillic/Korean/Thai |
| Capture | node-screenshots, then own X11 client, then monitor (Windows, focused only) | Monitor capture always: reads other apps |
| Matching | Unicode names, edit distance, no answer when two maps are too close | Latin-only folding |
| Models | Detection + Latin + Cyrillic shipped with the app | Download on first use |

## Measured
- Synthetic titles, 15 languages, hard backgrounds: 200/209 found on the first read.
- Packaged build, simulated game window, idle: 3.9% of one core (1.7.2: 5.9%).

## Not verified
Windows, a real niri or KDE session, a live match.
