// Plain words for everything the SmartSpectra SDK can report. Codes are the
// SDK's own (SmartSpectraErrorCode and ValidationCode, version 3.5.0).
//
// action is what the interface should offer:
//   'key' ask for the key again, 'retry' a button that starts again,
//   'close' nothing helps until the app is restarted, null no button.

export const ERRORS = {
  1: { id: 'invalid-state', text: 'The camera session was in the wrong state. Press try again.', action: 'retry' },
  2: { id: 'key-refused', text: 'Presage did not accept the API key. Copy it again from physiology.presagetech.com and paste it here.', action: 'key' },
  3: { id: 'configuration', text: 'This key or this SDK version does not offer the chest signal. Check that npm install finished, then try again.', action: 'retry' },
  4: { id: 'credits', text: 'The Presage account has no credits left. Add credits in the Presage portal, or use the simulated breathing.', action: 'key' },
  5: { id: 'network', text: 'The app could not reach Presage. Check the internet connection, then press try again.', action: 'retry' },
  6: { id: 'server', text: 'The Presage service had a problem. Wait a minute, then press try again.', action: 'retry' },
  7: { id: 'no-camera', text: 'The camera could not be opened. Connect one, close other apps that use it, then press try again.', action: 'retry' },
  8: { id: 'processing', text: 'The SDK stopped while reading the video. Press try again.', action: 'retry' },
  9: { id: 'frame-format', text: 'The camera sent a picture the SDK could not read. Try another camera.', action: 'retry' },
  10: { id: 'time-order', text: 'The camera sent pictures out of order. Press try again.', action: 'retry' },
  11: { id: 'time-gap', text: 'The camera paused for too long. Press try again, and close other heavy apps.', action: 'retry' },
  13: { id: 'metric-refused', text: 'This Presage key is not allowed to read breathing. Use a key with breathing enabled.', action: 'key' },
  14: { id: 'low-frame-rate', text: 'The camera is too slow. Add light, plug in the laptop, close other apps, then press try again.', action: 'retry' },
  // Raised by this app, not by the SDK.
  'no-key': { id: 'no-key', text: 'A Presage API key is needed for the camera. Paste it here, or use the simulated breathing.', action: 'key' },
  'camera-denied': { id: 'camera-denied', text: 'Camera access is turned off for this app. Allow it in the system privacy settings, then start the app again.', action: 'close' },
  'sdk-missing': { id: 'sdk-missing', text: 'The SmartSpectra SDK did not load on this computer. Run npm install again, or use the simulated breathing.', action: 'close' },
  'idle': { id: 'idle', text: 'The camera was turned off because nothing happened for a while. Press try again to go on.', action: 'retry' },
  'no-trace': { id: 'no-trace', text: 'The camera works but no chest signal has arrived. Sit back until your shoulders and chest are in view.', action: 'retry' }, // the page adds NO_TRACE_HINT
};

/** Added to 'no-trace' when the breathing rate was not requested: the one setting that may help. */
export const NO_TRACE_HINT = 'If your chest was in view, start over and turn on "Also ask for the breathing rate" under Camera options. It changes what leaves this computer.';

export function describeError(code, retryable) {
  const known = ERRORS[code];
  if (known) return { code, ...known, retryable: retryable ?? known.action === 'retry' };
  return { code, id: 'unknown', text: `The SDK reported a problem it does not explain (code ${code}). Press try again.`, action: 'retry', retryable: true };
}

// usable: false means the chest trace is not used while this lasts.
export const VIEWS = {
  0: { id: 'ok', text: 'The picture is good.', usable: true },
  1: { id: 'no-face', text: 'No face in view. Sit in front of the camera and look at it.', usable: false },
  2: { id: 'two-faces', text: 'More than one face in view. Only one person should be in the picture.', usable: false },
  3: { id: 'off-centre', text: 'Move sideways until your face is in the middle.', usable: true },
  4: { id: 'face-size', text: 'Move a little closer or a little further away.', usable: true },
  5: { id: 'too-dark', text: 'It is too dark. Add light in front of you.', usable: true },
  6: { id: 'too-bright', text: 'It is too bright. Turn down the light, or move away from the window.', usable: true },
  7: { id: 'no-chest', text: 'Your chest is not in view. Sit back or tilt the screen down.', usable: false },
  10: { id: 'camera-tuning', text: 'The camera is adjusting. Wait a moment.', usable: true },
  11: { id: 'slow-camera', text: 'The camera is slow. Add light and close other apps.', usable: true },
  12: { id: 'moving', text: 'You are moving a lot. Sit still.', usable: true },
  13: { id: 'too-close', text: 'Move back from the camera.', usable: true },
  14: { id: 'too-far', text: 'Move closer to the camera.', usable: true },
  15: { id: 'too-high', text: 'Your face is too high in the picture. Sit lower or tilt the screen up.', usable: true },
  16: { id: 'too-low', text: 'Your face is too low in the picture. Sit higher or tilt the screen down.', usable: true },
  17: { id: 'turned-away', text: 'Turn your face to the camera.', usable: true },
};

export function describeView(code) {
  return { code, ...(VIEWS[code] ?? { id: 'unknown', text: 'The camera view is not good yet. Face the camera with your chest in view.', usable: true }) };
}

/** On screen while simulated breathing is measured. Nobody is being looked for, so the camera line would be wrong. */
export const REPLAY_POSITION = 'Watch the chest line. The app is learning one normal breath.';

/** Advice while positioning, from Motion.measureBreathing(). */
export const POSITIONING = {
  waiting: 'Waiting for the first chest signal.',
  learning: 'Breathe normally. The app is learning the size of one of your breaths.',
  'no-signal': 'No chest signal yet. Sit back until your shoulders and chest are in view.',
  'too-faint': 'The chest movement is hard to see. Add light, wear a plain light top, or move closer.',
  uneven: 'Your breaths vary a lot in size. Breathe as you usually do and avoid talking.',
};

export const SIGNAL = {
  off: 'The camera is off.',
  starting: 'Starting the camera and checking the key.',
  waiting: 'Waiting for the chest signal.',
  ok: 'The chest signal is live.',
  late: 'The chest signal is late.',
  lost: 'The chest signal has stopped.',
  blocked: 'The camera cannot see your chest.',
};

/** The same states for simulated breathing, which must never be called live. */
export const SIMULATED = {
  off: 'The simulation is not running.',
  starting: 'The simulation is starting.',
  waiting: 'The simulation is starting.',
  ok: 'The simulation is running.',
  late: 'The simulated signal is late.',
  lost: 'The simulated signal has stopped.',
  blocked: 'The simulated signal is blocked.',
};

/** Fixed sentences the interface must show. */
export const WORDS = {
  notMedical: 'This is a rehearsal, not medical advice. Follow the instructions your hospital gives you.',
  doNotUse: 'If you have been told not to hold your breath, do not use this.',
  stopIfUnwell: 'Stop if you feel dizzy or unwell.',
  breatheAnytime: 'Breathe whenever you need to.',
  cleanLines: 'A line is clean if the chest hardly moved while it was taken (less than about 0.7 mm in this model).',
  noReading: 'No reading: the camera had no chest signal at that moment, so the line was left empty.',
  copies: 'Overlapping copies are normal during the scan. They close up as the lines fill in. Compare the two pictures: while the chest is still, they are the same.',
  model: 'This is a simplified model of a scan. The fruit is a drawing. No one is being scanned.',
};

const CONTACT = 'The SDK contacts Presage to check the key and this device, count credits and fetch its models. Presage sees your IP address. Usage reports (telemetry) are off.';

/**
 * Consent text as titled items. The item "leaves" is different when the
 * breathing rate is also requested. The source is Presage's privacy policy,
 * sections 4.2, 4.3 and 7, read on 25 December 2026.
 */
export function consentItems({ addRate = false } = {}) {
  return [
    { id: 'sees', title: 'What the camera sees', text: 'Your face and chest, while a rehearsal is running. The SmartSpectra SDK by Presage reads the video on this computer and turns it into a line that follows your chest.' },
    { id: 'stays', title: 'What stays on this computer', text: 'The video and the chest line. This app does not save or send either of them.' },
    { id: 'leaves', title: 'What leaves this computer', text: addRate
      ? `${CONTACT} You turned on the breathing rate, so expect the SDK to send numbers it measures, such as your breathing rate, to Presage's AI Insights service, which uses Anthropic. Apps cannot turn that off. This app never asks for or shows an Insight.`
      : `${CONTACT} Presage's policy says the SDK also sends numbers it measures, such as breathing rate, to its AI Insights service, which uses Anthropic, and that apps cannot turn this off. This app asks only for the chest and belly traces, so we do not expect rate or pulse numbers to be sent, but we cannot rule it out. It never asks for or shows an Insight.` },
    { id: 'stored', title: 'What is stored', text: 'This app stores nothing unless you press a save button. The chest line and the pictures are gone when you start over or close the window. The SDK keeps its own working files, such as models and a device key, in a SmartSpectraSDK folder in your user cache. Presage keeps what it receives under its own policy.' },
    { id: 'stop', title: 'How to stop', text: '"Turn camera off" is at the top of the window the whole time. During a hold, Stop or Escape ends the try and the camera stays on for the next one. The camera goes off by itself after the second try, and after 4 minutes without a new step.' },
  ];
}

/** The same as plain paragraphs. */
export const consentText = (options) => consentItems(options).map((item) => `${item.title}: ${item.text}`);
