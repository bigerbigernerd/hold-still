# Hold Still

A desk rehearsal of the breath-hold part of an MRI, for people who are nervous about one.

A voice says when to breathe and when to hold. A scanner knocks. A picture of a cut fruit is scanned one line at a time. Your own chest movement, read from the webcam by the [SmartSpectra SDK](https://presagetech.com/docs/smartspectra-sdk), moves the fruit while each line is taken. If you breathe, ghost copies stay in the picture. If you hold still, the fruit comes out sharp. You try twice and compare.

![The same fruit scanned twice. Left, breathing during the scan: ghost copies and smeared seeds. Right, holding still: a sharp picture.](docs/images/breathing-and-still.png)

*Both pictures come from the app, with simulated breathing.*

**This is a rehearsal, not medical advice. Follow the instructions your hospital gives you. If you have been told not to hold your breath, do not use this. Breathe whenever you need to, and stop if you feel dizzy or unwell.**

## Try it without a camera or a key

You need [Node.js](https://nodejs.org) 22.12 or newer. Nothing has to be installed for this.

```
npm run web
```

Open http://127.0.0.1:4173/ and press "Try it without a camera". With "You do the breathing" you hold the space bar, or a button on a phone, to breathe in. The breathing is simulated, and the window says so the whole time. Everything after the breathing is the same code as with the camera.

## Run it with your camera

Same three steps on macOS (Apple silicon), Windows x64 and Ubuntu 22.04 or newer. Intel Macs are not supported by the SDK.

1. Get an API key at https://physiology.presagetech.com.
2. In this folder:

   ```
   npm install
   ```

   This downloads about 400 MB, because the SDK package brings its files for every system.
3. Start the app, press "Use my camera" and paste the key:

   ```
   npm start
   ```

The key is kept in memory only. To avoid pasting it each time, copy `.env.example` to `.env` and put it there. Git ignores `.env`.

`npm run check-sdk` tells you whether the SDK loads and which cameras it sees. It starts nothing and needs no key.

| System | First start |
| --- | --- |
| macOS | Allow the camera when asked. If no question appears: System Settings, Privacy & Security, Camera |
| Windows | Settings, Privacy & security, Camera: let desktop apps use the camera. Keep the project in a folder with plain English letters in its path |
| Ubuntu | The SDK needs Vulkan: `sudo apt install mesa-vulkan-drivers`. On 24.04 see the sandbox line under "If something goes wrong" |

For a good signal: light from the front, a plain light top, shoulders and chest in the picture, camera on something firm, no talking. The first reading takes 30 to 90 seconds.

Not tried with a real camera yet. When it has been, this line will name the computer and the camera.

## Where the SDK is used

The app uses one live signal, the chest breathing trace (`breathing.upperTrace`). It decides where the fruit is when each line is taken.

| File | What it does |
| --- | --- |
| [electron/sdk.js](electron/sdk.js) | Creates the session, picks the camera, requests `CHEST_BREATHING` and `ABDOMEN_BREATHING`, turns telemetry off, decodes the trace, passes on the framing advice, handles every SDK error |
| [electron/main.js](electron/main.js), [electron/preload.cjs](electron/preload.cjs) | Camera permission and the small bridge that hands numbers to the window |
| [src/sources/smartspectra.js](src/sources/smartspectra.js) | Window side: samples in, SDK time put on the app's clock |
| [src/core/motion.js](src/core/motion.js) | Trace to displacement: size of a normal breath, drift removal, holes |
| [src/controller.js](src/controller.js) | `#acquire()` asks for the displacement at the moment of each line |
| [src/core/scan.js](src/core/scan.js) | Displacement to picture |

The SDK runs in Electron's main process, so drawing in the window cannot slow the camera down.

## How the picture is made

An MR scanner does not take a photograph. It records the picture's frequencies, called k-space, one line at a time. If the body moves between lines, the lines do not fit together and copies of the body appear above and below it. Those copies are called ghosts.

Hold Still does this with a drawing of a fruit:

1. It computes the k-space of the drawing: 256 lines.
2. It takes them one after another in 8 seconds (or 13, if you choose the longer hold), in four interleaved passes.
3. At the moment of each line it reads how far your chest has moved from where it rests, and shifts that line by the same distance. A shift in space is a turn in phase, `exp(-i 2π ky d / N)`.
4. It adds the lines up. The ghosts you see come out of this sum. None is drawn on.

![The scan screen](docs/images/scan.png)

*Simulated breathing. The ring shows the lines in the order they were taken. The strip below shows the chest and the lines on one time axis. Coral means the chest moved. The small picture on the right is the same scan with the chest still.*

![Three fruits: held, one breath, breathing throughout](docs/images/outcomes.png)

*Simulated. Left: a hold. Middle: one breath. Right: breathing all the way through.*

[docs/model.md](docs/model.md) has the details and what is left out.

## Limits

- It is a simplified model. The fruit moves up and down as one piece. A body bends, and real scanners have ways to work around motion. Many scans need no breath-hold at all.
- It says nothing about how your own scan will go, and nothing about your health.
- The camera shows movement of the chest, not breathing itself. The app cannot tell whether you are breathing. Do not use it to watch over anyone.
- Presage describes breathing between 4 and 40 breaths a minute, and says its model is not for detecting that breathing has stopped. A breath-hold is outside that range. The app only uses the trace to see movement, and marks lines without a reading as "no reading".
- The trace forgets position. If you breathe in and then hold with full lungs, only the lines during that breath are marked. A real scan would be affected for the rest of the time.
- Light, clothes and camera change the count of clean lines. It is a count for the picture, not a score for you.
- 10 mm for a normal breath is an assumption, not a measurement of you.

SmartSpectra numbers are for general wellness and information only. They are not cleared by the FDA and are not for diagnosis or treatment.

## Privacy

The camera stays off until you have read what it does and ticked a box. The video is read on your computer. This app saves nothing unless you press a save button, and "Turn camera off" is on screen the whole time. The SDK does contact Presage, and Presage's policy describes an AI service that apps cannot switch off. [PRIVACY.md](PRIVACY.md) says exactly what is known and what is not.

## If something goes wrong

| Problem | What to do |
| --- | --- |
| `npm start` ends at once in the VS Code terminal | `env -u ELECTRON_RUN_AS_NODE npm start`, or use another terminal |
| "The SUID sandbox helper binary was found, but is not configured correctly" (Ubuntu 24.04) | `sudo chown root node_modules/electron/dist/chrome-sandbox && sudo chmod 4755 node_modules/electron/dist/chrome-sandbox` |
| No chest line after a minute | Sit back until your shoulders and chest are in the picture, add light from the front. If it stays empty, the app offers to ask for the breathing rate as well. That changes what is sent to Presage, and the consent page says how |
| Nearly black picture on Linux after another SmartSpectra app ran | `v4l2-ctl -d /dev/video0 -c auto_exposure=3 -c white_balance_automatic=1` |
| "The camera is too slow" | More light, plug in the laptop, close other apps |
| "The app could not reach Presage" | Every session needs the internet. Some networks block outgoing port 80, which also stops the key check |
| No voice | Check "Sound on" at the top. Every spoken line is also on screen |

Press D for the engineer view: sample rate, delay, the breath that was learnt, and the raw trace.

## Tests

```
npm test
```

They need no key, no camera and no `npm install`. They check the arithmetic of the scan against a slow independent version, the drift removal, the order of the steps, and the SDK session against a stand-in.

With simulated breathing, 50 different seeds each, an 8 second scan gives:

| Simulated person | Clean lines of 256 (lowest, middle, highest) |
| --- | --- |
| Holds | 256, 256, 256 |
| Takes one breath | 137, 167, 174 |
| Breathes throughout | 33, 48, 61 |

That checks the program, not people. There are no results from real people yet.

## Credits and licence

Written with Claude Code. Fonts, voice, packages and methods are listed in [CREDITS.md](CREDITS.md). The code is under the MIT licence, see [LICENSE](LICENSE). The SmartSpectra SDK has its own terms.
