// The only bridge between the window and the main process. CommonJS, because
// sandboxed preload scripts cannot be ES modules.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('holdStill', {
  info: () => ipcRenderer.invoke('info'),
  setKey: (key) => ipcRenderer.invoke('set-key', String(key)),
  start: (options) => ipcRenderer.invoke('start', { addRate: Boolean(options?.addRate), preview: Boolean(options?.preview), camera: options?.camera ? String(options.camera) : null }),
  stop: () => ipcRenderer.invoke('stop'),
  setPreview: (on) => ipcRenderer.invoke('set-preview', Boolean(on)),
  saveTrace: (json) => ipcRenderer.invoke('save-trace', String(json)),
  onEvent: (fn) => { ipcRenderer.on('sdk', (_event, message) => fn(message)); },
});
