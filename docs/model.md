# The model, and what it leaves out

## From fruit to picture

1. The fruit is a drawing made by code (`src/core/phantoms.js`), 256 x 256 pixels.
2. Its two-dimensional Fourier transform is computed once. MR scanners collect this transform ("k-space"), one row at a time.
3. 256 lines (rows of k-space) are taken in 8 seconds, one every 31 ms, or in 13 seconds in the longer hold. The chest displacement `d`, in pixels, is read at the moment of each row. Breathing in moves the fruit up. Row `ky` is multiplied by `exp(-i 2 pi ky d / 256)`, which is what a shift of the object does to it.
4. A little noise is added to each row, as a receiver would.
5. Each row adds its own stripe pattern to the picture, so the picture grows on screen from the rows taken so far.
6. The same rows, with the same noise, are also added up without any displacement. This is the small picture "Same lines, chest still". When the scan is complete, the two finished pictures are compared (root mean square of the difference, as a share of the still one). Below 0.05 the result says that ghosts can hardly be seen, below 0.18 that they are faint, above that that they are easy to see. The two limits were set by eye on simulated pictures.

Rows are taken in four interleaved passes. Each pass runs from one edge of k-space through the centre to the other edge and takes every fourth row. After the first pass there are four overlapping copies, a quarter of the picture apart. The later passes cancel the extra copies if the object has not moved. If it has, they do not cancel. ![The picture growing over the scan](images/growth.png)

*Simulated. Top: nothing moves. Bottom: one breath during the scan.*

With one straight pass (`scan.passes = 1`) the same motion gives a smear of about the same total error, and the copies are only a few pixels apart.

## From chest to pixels

The SDK gives a chest trace in arbitrary units. It shows movement and slides back to its middle within seconds. So the app uses

    displacement = (trace, averaged over 0.2 s, minus the median of the last 0.3 breaths) / size of one normal breath

and calls one normal breath 10 mm of a 350 mm wide picture, which is 7.3 pixels. The size of one normal breath is measured in the same way while the person breathes normally: three whole breaths, or two after 40 seconds for people who breathe slowly. 10 mm is an assumption, not a measurement of the person.

The SDK does not document which way the trace goes when you breathe in. The app compares the time after "take a breath in" with the time after "breathe out" and turns the trace if needed. If that is not clear it leaves it. The direction changes which way the fruit moves, not how many lines are clean.

"Clean lines" is the number of rows taken with a displacement under half a pixel, about 0.7 mm in this model. It is a count, not a score. Lines between half a pixel and one pixel are drawn paler, as "settling".

If no sample is available for a row, the row stays empty and is shown as "no reading". Nothing is filled in.

The SDK also marks each sample as stable or not. Its documentation says this flag comes from the breathing rate, which the app does not ask for and which cannot be stable during a hold. So the flag is recorded and shown in the engineer view (`unstableLines`) and in a saved trace, but it does not change the picture. How often it says stable during a real hold has not been measured yet.

## What is simplified

- The object moves as one rigid piece, up and down in the picture. A real body bends, and organs move differently from the chest wall.
- One slice, one receiver, no contrast effects, no movement within a row, no correction. Real scanners use several methods against motion, and many scans do not need a breath-hold.
- A very slow movement (less than roughly an eighth of a breath per second) is treated as drift of the sensor and does not count.
- The number of clean lines depends on the camera, the light and the clothes, as well as on the person.
- It sees movement, not position. If you breathe in and then hold with full lungs, only the lines during that breath are marked. A real scan would be affected for the rest of the time.
- A breath-hold is outside the range Presage documents for its breathing model (4 to 40 breaths a minute), and Presage says the model is not for detecting that breathing has stopped. The app cannot tell whether a person is breathing and must not be used to watch over anyone.
- It says nothing about how a real scan would go.

## Tuning on a real recording

All constants are in `src/core/tuning.js`, one comment each. Save a trace in the app (key D, then the save button), then:

    node tools/analyse.mjs my.trace.json --sweep

This prints the sample rate, holes, the breath that was learnt and the clean lines of each scan for a range of settings, and writes an SVG with the raw trace, the displacement and the resulting pictures. Values can be tried with `--set trace.baselineShare=0.35`.

A video file can stand in for the camera: `node tools/trace-from-video.mjs clip.mp4 clip.trace.json` (needs a key, uses credits).

What to look at first on a real trace:

| If | change |
| --- | --- |
| a good hold loses its first rows | `session.settle` up |
| a good hold loses rows everywhere | `trace.smoothWindow` up, then `scan.cleanLimit` up |
| rows stay marked long after a single breath | `trace.baselineShare` down |
| a real breath in the hold looks too small | `trace.baselineShare` up |
| positioning takes too long | `calibration.minSeconds`, `calibration.maxUneven` |
| rows are "no reading" although the trace goes on | `trace.maxGap`, `scan.lateRowWait` |
