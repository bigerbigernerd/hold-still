// Electron main process: one window, one SmartSpectra session, no remote content.

import { app, BrowserWindow, dialog, ipcMain, net, protocol, session, systemPreferences } from 'electron';
import { writeFile } from 'node:fs/promises';
import { dirname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SdkSession, loadSdk } from './sdk.js';
import { clean, readSettings } from './key.js';

const here = dirname(fileURLToPath(import.meta.url));
const project = join(here, '..');
const source = join(project, 'src'), assets = join(project, 'assets'); // the page, and its voice and font under /assets/
const settings = readSettings(join(here, '..', '.env'));

// The page is served from app://hold-still/ so that ES modules load and the
// security policy below applies. Nothing outside src/ and assets/ can be reached.
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
export const POLICY = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' data: blob:", "media-src 'self' blob:",
  "font-src 'self'", "connect-src 'self'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join('; ');

async function serve(request) {
  const path = normalize(decodeURIComponent(new URL(request.url).pathname));
  const file = path.startsWith(join(sep, 'assets', sep)) ? join(project, path) : join(source, path === sep ? 'index.html' : path);
  if (![source, assets].some((root) => file.startsWith(root + sep))) return new Response('Not found', { status: 404 });
  try {
    const reply = await net.fetch(pathToFileURL(file).href);
    const headers = new Headers(reply.headers);
    headers.set('Content-Security-Policy', POLICY);
    headers.set('X-Content-Type-Options', 'nosniff');
    if (file.endsWith('.js')) headers.set('Content-Type', 'text/javascript');
    return new Response(reply.body, { status: reply.status, headers });
  } catch { return new Response('Not found', { status: 404 }); }
}

let window = null;
const loaded = loadSdk();
if (loaded.error) console.error('SmartSpectra SDK did not load:', loaded.error);
const send = (event) => { if (window && !window.isDestroyed()) window.webContents.send('sdk', event); };
const sdk = new SdkSession(loaded, send);

/** 'ok' or an error code for the window. macOS asks the person; Windows only reports. */
async function cameraAllowed() {
  if (process.platform === 'darwin') {
    if (systemPreferences.getMediaAccessStatus('camera') === 'granted') return true;
    return systemPreferences.askForMediaAccess('camera');
  }
  if (process.platform === 'win32') return systemPreferences.getMediaAccessStatus('camera') !== 'denied';
  return true;
}

const handle = (channel, fn) => ipcMain.handle(channel, (event, ...args) => {
  if (event.senderFrame?.url && !event.senderFrame.url.startsWith('app://hold-still/')) throw new Error('Not allowed');
  return fn(...args);
});
handle('info', () => ({
  hasKey: Boolean(settings.key), addRate: settings.addRate, recordedVideo: Boolean(settings.video), platform: process.platform,
  sdkVersion: loaded.sdk?.SmartSpectraSDK.version ?? null, sdkError: loaded.error ? 'sdk-missing' : null,
  cameras: loaded.error ? [] : sdk.cameras(),
}));
handle('set-key', (key) => { settings.key = clean(key); });
handle('start', async (options) => {
  if (settings.key && !settings.video && !(await cameraAllowed())) { send({ type: 'error', code: 'camera-denied' }); return; }
  await sdk.start(settings.key, { ...options, file: settings.video });
});
handle('stop', () => sdk.stop());
handle('set-preview', (on) => sdk.setPreview(on));
handle('save-trace', async (json) => {
  if (JSON.parse(json).format !== 'hold-still-trace') throw new Error('Not a trace');
  const { canceled, filePath } = await dialog.showSaveDialog(window, { title: 'Save the chest trace numbers', defaultPath: 'hold-still.trace.json' });
  if (canceled || !filePath) return false;
  await writeFile(filePath, json);
  return true;
});

function open() {
  window = new BrowserWindow({
    width: 1280, height: 800, useContentSize: true, minWidth: 900, minHeight: 640, backgroundColor: '#eceae5', title: 'Hold Still', autoHideMenuBar: true,
    webPreferences: { preload: join(here, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.on('closed', () => { window = null; sdk.stop({ quiet: true }); });
  window.loadURL('app://hold-still/index.html');
}

app.whenReady().then(() => {
  protocol.handle('app', serve);
  // The window never opens a camera or microphone. The SDK does, in this process.
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, done) => done(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  open();
  app.on('activate', () => { if (!window) open(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

let leaving = false;
app.on('before-quit', async (event) => {
  if (leaving) return;
  leaving = true;
  event.preventDefault();
  await Promise.race([sdk.stop({ quiet: true }), new Promise((r) => setTimeout(r, 5000))]);
  app.quit();
});
