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
