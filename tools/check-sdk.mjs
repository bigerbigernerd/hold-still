// Does the SDK load here, and which cameras does it see? Starts nothing and needs no key.
import { SdkSession, loadSdk } from '../electron/sdk.js';
const loaded = loadSdk();
if (loaded.error) { console.error(`The SmartSpectra SDK did not load: ${loaded.error}`); process.exit(1); }
console.log(`SmartSpectra SDK ${loaded.sdk.SmartSpectraSDK.version} loaded on ${process.platform}-${process.arch}, Node ${process.version}`);
const cameras = new SdkSession(loaded, () => {}).cameras();
console.log(cameras.length ? `Cameras: ${cameras.map((c) => c.name).join(', ')}` : 'No camera found');
process.exit(0);
