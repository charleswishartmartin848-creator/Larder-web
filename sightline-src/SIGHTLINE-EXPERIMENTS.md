# Sightline 3 brainstorm (wacky allowed) — each idea gets a measured test or a reason it was skipped
1. Decode at full camera resolution (1920) instead of 1280.
2. Sharpen the camera picture before decoding (undo blur).
3. Average two camera frames (sender holds each code for 2+ frames): less noise.
4. Read only the green channel (sharpest on phone sensors, least colour fringing).
5. Contrast stretch / local histogram equalisation (glare, vignetting).
6. Fewer, bigger codes (1 code) vs more, smaller (2, 4): find the sweet spot per condition.
7. Smaller QR version (1465 bytes) = bigger modules: more reads, less per read.
8. Lower error correction (L) = more data per code; higher (M) = survives blur.
9. RGB multiplexing: 3 different QR codes in the red, green and blue channels of one frame = 3x data per frame (wacky).
10. Two-shade trick: draw codes as pure black/white but bigger quiet zone.
11. Retry a failed frame sharpened only when plain decode fails (cost only on misses).
12. Super-resolution: stack several camera frames of the same code with sub-pixel shifts.
13. Inverted codes on alternate frames to cancel screen non-uniformity / burn-in.
14. Blur-matched decode: try a deconvolution (Wiener) with the estimated blur.

## Results (offline: Decimen's real decoder on simulated phone-to-phone footage, 1280-wide capture; % = codes read of codes shown)
| Test | Stock Decimen | Result | Kept? |
|---|---|---|---|
| Steady phone, moire on one code | 48% | sharpen only 50%; smooth+sharpen 87%; ladder 86-88% | ladder yes |
| Blurry, shaky phone | 4% | sharpen (sigma 1.4, x3) 70%; ladder 65-71% | ladder yes |
| Very harsh | 0% | 5-15% | - |
| Perfect frames | 100% | 100% (no harm) | - |
| 1920 capture instead of 1280 | | small gain, 2x decode time | no |
| Average 2 camera frames | | 1% (codes change every camera frame) | no |
| Green channel only | | worse (9% vs 15%) | no |
| Contrast (CLAHE) | | 0% | no |
| Local threshold | | 22% vs sharpen 78% | no |
| Deblur (Wiener) | | 51%, below unsharp 78% | no |
| 60 fps on a 60 Hz screen (Decimen default) | 0% | 2% | auto 30 fps confirmed |
| 20 fps / 15 fps on 60 Hz | | more reads, less data (87 / 71 KB/s vs 137) | 30 fps |
| 1 code vs 2 codes | | 1 code: 97-100% read but 86-89 KB/s; 2 codes: 114-153 KB/s | 2 codes on phones |
| 4 codes | | 0% (too small for a phone camera) | no |
| Smaller codes (1465 bytes) | 51-89% | 99-100% read, 87-88 KB/s | fallback only |
| WACKY: 3 codes in red/green/blue | | steady: 247 KB/s (1.6x best grey); blurry: 20 KB/s | not shipped: fails in blur |
| Clean up only around unread codes | | browser test inconclusive, mild maybe worse | no |
| Harsh conditions: smaller codes (1465 bytes) | 0-5% (2953) | 81% read, 71 KB/s vs 7 KB/s (10x) | can't auto-switch one-way, so: |
| "Slow?" hint when blocks trickle in (old hint vanished after the first decoded frame) | never shown | shows after 12 s when <3 new blocks in 6 s, points to smaller codes | yes |

## Round 2: colour turbo
| Test (offline, simulated phone, 1280 capture) | Plain codes (2953 bytes) | Turbo, 2953 bytes | Turbo, 1465 bytes |
|---|---|---|---|
| Steady phone | 153 KB/s | 229 KB/s | 132 KB/s |
| Blurry, shaky | 114 KB/s | 6 KB/s | 145 KB/s |
| Very harsh | 7 KB/s (71 with 1465 plain) | - | 33 KB/s |
Real sender page + real receiver page, filmed by the simulator: turbo transfer works end to end.
Shipped as a sender switch ("colour turbo"), off by default; switching it on drops the code size to 1465.
