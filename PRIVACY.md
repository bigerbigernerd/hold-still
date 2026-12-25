# Privacy

Hold Still is a program you run on your own computer. It has no server and no accounts. The author receives nothing from it.

This page separates what the app does, which you can check in the code, from what Presage says about its SDK, which is Presage's statement.

## Consent

- The camera is off when the app starts. It turns on only after you open "Use my camera", tick a box that is empty at first, and press "Turn the camera on".
- The page above that box says what the camera sees, what stays, what leaves, what is stored and how to stop.
- If you change a setting that changes what leaves the computer, the tick is removed and you have to agree again.
- Only film yourself, or someone who has read the page and agreed.
- With "Try it without a camera" nobody is filmed and the SDK is not started.

## What the app does

| Data | Where it is | How long |
| --- | --- | --- |
| Camera video | Read by the SDK in memory on your computer. The app does not save or send it. A small preview is shown only if you turn it on | Not kept |
| Chest trace (numbers and times) | In memory | Until you press "Turn camera off" or "Start over", or close the app |
| The two pictures of the fruit | In memory. "Save the two pictures" writes one PNG where you choose. It has no name and no date in it | Same, or as long as you keep the file |
| Trace file, only from the engineer view | Written where you choose, after a question. Numbers and times only | As long as you keep the file |
| Presage API key | In memory, or in your own `.env` file, which git ignores | Until the app closes |

The camera goes off by itself after the second try, and after 4 minutes without a new step.

The app's window has no camera access and its security policy allows no connection to any website. No analytics, no advertising, no crash reports.

## What the SDK does

The SDK is made by Presage and talks to Presage directly. This part comes from [Presage's privacy policy](https://presagetech.com/legal/privacy-policy) and SDK documentation, read on 25 December 2026. They can change.

- **Key check and credits.** Every session contacts Presage to check the API key and the device, count credits and fetch models. Presage receives the app's credentials, a hashed device identifier, the SDK version and your IP address (section 4.3).
- **Telemetry.** Turned off by this app (`enableTelemetry: false` in [electron/sdk.js](electron/sdk.js)).
- **AI Insights.** The policy says the SDK automatically sends numbers it derives, such as heart rate, breathing rate and heart rate variability, to Presage's Insights service, without images, video or face data (4.2). Presage uses Anthropic for it and says Anthropic does not train on these numbers and keeps them for a limited time (7.1). Apps cannot turn this off (7.4).
- **What that means here.** Hold Still asks the SDK only for the chest and belly movement traces, not for heart rate, heart rate variability or breathing rate. The SDK documentation says Insights start when breathing and heart measurements are both active. So the author does not expect such numbers to be sent, but cannot see inside the SDK and cannot rule it out. The app never asks for an Insight and never shows one. If one arrives it is counted and dropped unread. This has not been observed in a real session yet.
- **One optional setting** also asks for the breathing rate. It is off, and is meant for cameras where no chest trace arrives. With it on, expect breathing rate numbers to go to the Insights service. The consent page changes to say so.
- **How long Presage keeps things (10.1).** Insights requests and answers, and device records: while the developer account that owns the key is active, then deleted within 60 days after it closes. Usage records and telemetry: up to 365 days. Logs: up to 365 days, security records up to seven years.
- **Files on your computer.** The SDK keeps its own working files, such as models and a device key, in a folder named `SmartSpectraSDK`: `~/Library/Caches/` on macOS, `%LOCALAPPDATA%\` on Windows, `~/.cache/` on Linux. You can delete it when the app is closed.

## Deleting

Closing the app deletes everything the app holds. Files you saved yourself, your `.env` and the SDK's folder are yours to delete. For anything Presage holds, write to Presage. Its policy gives the address.

## Not for watching people

Hold Still cannot tell whether someone is breathing and is not made for that. It must not be used to monitor anyone.
