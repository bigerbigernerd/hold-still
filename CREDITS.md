# Credits

## How this was made

The code, the drawings and the documents were written with [Claude Code](https://claude.com/claude-code), directed by the author.

## Runs in the app

| What | Version | Licence |
| --- | --- | --- |
| [SmartSpectra SDK for Node.js](https://www.npmjs.com/package/@smartspectra/node-sdk) by Presage Technologies, with its files for each system | 3.5.0 | Presage's own terms, https://physiology.presagetech.com/tos. It bundles FFmpeg (LGPL) and other libraries |
| [Electron](https://www.electronjs.org) | 45.8.2 | MIT |
| Familjen Grotesk, the typeface, by the Familjen Grotesk Project Authors, through `@fontsource-variable/familjen-grotesk` | 5.3.1 | SIL Open Font License 1.1, copy in `assets/fonts/OFL.txt` |
| The spoken lines in `assets/voice`: made with [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) by hexgrad, voice `af_heart`. It is a synthetic voice | 1.0 | Apache-2.0. The model page names no separate licence for the voice |

Installed by those packages: koffi 2.16.4, debug, env-paths, ms, progress, undici, undici-types, @electron/get, @electron-internal/extract-zip and @types/node (MIT); protobufjs 7.6.6 and @protobufjs/* (BSD-3-Clause); long 5.3.2 and sumchecker (Apache-2.0); semver (ISC); graceful-fs (BlueOak-1.0.0).

The fruit, the simulated breathing and the scanner's knocking are computed by this repository. No photographs, no medical images and no recordings of a real scanner are used.

## Used once to make the voice, not included

kokoro 0.9.4 (Apache-2.0), kokoro-onnx 0.6.1 (MIT), phonemizer with eSpeak NG (GPL-3.0), PyAV (BSD-3-Clause), and whisper-small.en by OpenAI (Apache-2.0) to check the words. The scripts are in `assets/voice/source`.

## Methods and sources

- Shifting an object multiplies each k-space line by a phase. This is the Fourier shift theorem. That movement between lines gives ghosts along the phase-encoding direction is standard MR physics. The code is written from the formula, not taken from another project.
- Holding the breath during parts of a body MRI: [RadiologyInfo.org, Body MRI](https://www.radiologyinfo.org/en/info/bodymr).
- [DRY STATIC](https://dev.to/chintanonweb/i-built-a-breath-hold-trainer-that-does-not-trust-the-stopwatch-4236), an entry in round one of the same challenge, checks breath-holds for freedivers from the same SDK trace. It came first. No code was taken from it.
