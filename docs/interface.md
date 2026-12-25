# The interface contract

`src/controller.js` holds all logic. The page only shows state and calls methods. `src/app.js` decides which screen is up and what it says, `src/views/` draws (ring, strip, people, explanation, saved picture, engineer view), `src/styles.css` holds the look, and `src/sound/` plays the voice and the scanner.

```js
import { createController } from './controller.js';
import { ReplaySource } from './sources/replay.js';
import { SmartSpectraSource } from './sources/smartspectra.js';

const live = SmartSpectraSource.available() ? new SmartSpectraSource() : null; // null in an ordinary browser
const app = createController({ replay: new ReplaySource({ scenario: 'through' }), live });
```

The page is served from `app://hold-still/` in Electron and from any static server in a browser. The security policy allows only files from `src/`, and the voice and the font from `assets/`: no inline scripts, no inline `style=""` attributes, no fonts or images from elsewhere. Setting `element.style.x` from a script is fine.

## Phases

`consent` > `positioning` > `ready` > `prompts` > `settle` > `scan` > `finishing` > `result` > `ready` (second try) > ... > `compare`

| Phase | Length | What happens | What the person can do |
| --- | --- | --- | --- |
| consent | until agreed | camera off | `setMode` `setSubject` `setKey` `setCamera` `setPreview` `setAddRate`, then `acceptConsent` |
| positioning | about 7 s in replay, at least 18 s live, often more | learns the size of a normal breath | read `state.positioning.text` and `state.view.text`; after 60 s (`positioning.stuck`) also `reposition`, and `useAnyway` if `positioning.canSkip` |
| ready | until begun | camera on | `begin`, `reposition`, `setScanSeconds` |
| prompts | 10 s, second try 8.8 s | "breathe in", "breathe out", "hold" (`state.step` is `in`, `out`, `hold`; `state.breath` has the lengths) | `stop` |
| settle | 2.5 s | the chest comes to rest | `stop` |
| scan | 8 s as the page starts it, or 13 s | rows arrive, the scanner knocks | `stop` |
| finishing | 2 s, up to 4 s with a slow signal | "You can breathe normally" with the finished picture; waits for late samples | `stop`, which keeps a finished picture |
| result | until continued | first picture | `next`, `redo` (replaces it), `reposition` (then the second try) |
| compare | until deleted | both pictures, camera off | `deleteEverything` |

Lengths come from `src/core/tuning.js` and may change. Use `state.progress` (0 to 1 in `prompts`, `settle` and `scan`) and events, not your own timers. `state` is sent on changes only, so call `app.getState().progress` in an animation frame for a smooth bar.

## Methods

| Method | Use |
| --- | --- |
| `getState()` | the current state, see below |
| `setMode('live' or 'replay')` | before consent |
| `setSubject(id)` | `orange`, `pomegranate`, `kiwi`; not after the first try has begun |
| `setScenario(id)` | replay only: `hold`, `one-breath`, `through`, `manual`; any time before `begin` |
| `setBreath(true or false)` | replay with `manual`: true while breathing in. Bind to the space bar and to touch |
| `await setKey(text)` | live: hands the key to the main process, returns whether a key is set. Clear the field after it |
| `await refreshLive()` | live: `{ hasKey, sdkVersion, sdkError, cameras: [{ id, name }], platform, addRate, recordedVideo }`. Call once at the start |
| `setScanSeconds(seconds)` | length of the scan, 5 to 20, between tries. `state.holdSeconds` is the whole hold, counted from the words "now hold": about 13 s for a scan of 8 s, 18 s for 13 s. The same rows are taken, faster or slower. Each try keeps its own length |
| `setCamera(id)`, `setPreview(bool)` | live. The preview can also be switched while running |
| `setAddRate(bool)` | live, before consent. The consent text changes, so clear the "I agree" tick |
| `await acceptConsent()` | turns the signal on |
| `begin()` `stop()` `next()` `redo()` `reposition()` `useAnyway()` | see the phase table |
| `await retry()` | after a problem: starts the camera again, measures the breath again, keeps a finished first try |
| `await deleteEverything()` | camera off, all numbers and pictures forgotten, back to consent |
| `paintPicture(canvas, tryNumber)` | draws the picture so far, sets the canvas to 256 x 256. Enlarge with CSS |
| `paintStill(canvas, tryNumber)` | the same lines with the chest still, for the small picture beside it |
| `paintSplit(canvas, id, shiftAt, edge)` | left of `edge` the picture with movement, right of it without. For the first screen |
| `paintKspace(canvas, tryNumber, colours)` | the rows at their place in k-space; `colours = { clean, moved, settling, missing, waiting }` as `[r, g, b]`; `settling` is for moved lines under one pixel |
| `paintLines(canvas, tryNumber, colours)` | the same rows as upright lines in the order of time, so they line up with the chest trace |
| `paintMoved(canvas, id, shiftAt)` | what a whole scan looks like for a given movement; `shiftAt(share of the scan)` in pixels. For the explanation |
| `paintSubject(canvas, id)` | the clean fruit, for a picker. The first call per fruit takes a few tenths of a second |
| `rows(tryNumber)` | `[{ seconds, place, state, shift }]` in the order of time, for a strip under the picture. `state` is `clean`, `moved` or `missing`; `shift` is in pixels |
| `engineer()` | numbers for the hidden view: sample rate, delay, calibration, SDK frame rate, insights received |
| `traceFile()` | an object to save as JSON. Ask first. In Electron pass the text to `window.holdStill.saveTrace(json)` |

Values: `app.subjects` (`id`, `name`, `alt`), `app.scenarios` (`id`, `name`, `about`), `app.consent` (paragraphs for the current settings), `app.consentItems` (the same as titled items, empty in replay), `app.words` (fixed sentences), `app.liveAvailable`.

Methods called in the wrong phase throw.

## Events

`app.on(name, fn)` returns a function that unsubscribes.

| Event | Detail |
| --- | --- |
| `state` | the full state, on every change |
| `say` | `{ id, text }`: speak it and show it. ids: `position` `ready` `breathe-in` `breathe-out` `hold` `relax`. All texts are in `LINES` in `core/session.js` |
| `hush` | stop speaking now |
| `scanner` | `{ on }`: start or stop the knocking |
| `row` | `{ index, place, state, shift, seconds }`, 256 per try, 20 to 32 a second |
| `picture` | `{ attempt, total, done, clean, moved, missing, cleanShare }`: repaint now |
| `trace` | `{ points: [{ t, shift, value, smooth, reference }], now }`, about 30 points a second. `shift` is in pixels and null when there is no reading or no calibration yet: leave a hole in the line. One normal breath is about 7 pixels |
| `raw` | samples as they came in |
| `problem` | `{ code, id, text, action, retryable }`, also in `state.problem` |
| `retrying` | `{ attempt, of }` after a network error; no action needed |
| `preview` | `{ width, height, pixels }`: RGBA, up to 320 wide, about 12 a second. Mirror it with CSS |

`problem.action`: `key` = show the key field, then `setKey()` and `retry()`; `retry` = a "Try again" button; `close` = the app has to be restarted. The camera also turns itself off after 4 minutes without a new step in `ready` or `result` (`id: 'idle'`). In all cases also offer the simulated breathing (`deleteEverything()`, then `setMode('replay')`).

## State

```js
{
  phase, step, attempt, attemptsTotal, progress,
  mode, simulated,           // simulated: true in replay
  sourceLabel,               // show this always: it says whether the signal is live or simulated
  sourceState,               // 'stopped' 'starting' 'running' 'ended'
  settings: { mode, subject, addRate, preview, camera, scenario, scanSeconds },
  breath,                    // seconds for "breathe in" and "breathe out" in this try
  holdSeconds, holdEndsAt,   // length of the whole hold; when it ends, on the clock of the trace points, or null
  directionKnown,            // whether "up is breathing in" is known
  live,                      // the last refreshLive() result, or null
  signal: { state, age, text },   // off starting waiting ok late lost blocked
  view: { code, id, text, good }, // live only: the SDK's framing advice in plain words, or null
  scanStartsAt,              // time of the first row on the clock of the trace points, from "settle" on, else null
  positioning: { progress, breaths, problem, canSkip, stuck, text },
  calibrated, problem,
  attempts: [{ number, subject, subjectName, complete, total, done, clean, moved, missing, cleanShare, enoughSignal, unstable, difference, noisy, summary, mode, scenario, seconds }],
}
```

## What the page must show

- `words.notMedical` and `words.doNotUse` before anything starts, and `words.breatheAnytime` during the hold.
- `sourceLabel`, so that simulated breathing or a recorded clip is never taken for a live signal.
- `app.consent` in full, with a tick before `acceptConsent()`.
- `words.cleanLines` near the count, `words.noReading` when `missing` is above 0. `words.copies` is under "How this works", and `paintStill` beside the picture shows the same thing during the scan.
- If `enoughSignal` is false, show `summary` and do not compare that try.
- A Stop button during `prompts`, `settle` and `scan`.
- Never a verdict about the person. The count describes the picture.

For most of a perfect hold the picture shows overlapping copies, because only some of the rows are in. A nervous person could take that for a mistake of theirs. That is what the small picture is for: while the chest is still, both look the same.

## Rules of the look

- Coral means "the chest moved" and nothing else. Its pale version means the chest was settling (under one pixel). The calm blue-green means "holding" and nothing else. Buttons, progress and focus are graphite.
- Colour is never the only sign: moved lines are longer on the ring, bumps in the trace, and named in words beside it.
- The strip has one time axis: the chest trace above, the lines taken at that moment below.
- The sentence about a try comes from `src/core/story.js`. It describes the picture, never the person's health.
- A text in `LINES` (`core/session.js`) that has no recording in `assets/voice` is shown but not spoken.
