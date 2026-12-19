const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getManifest: () => ipcRenderer.invoke('get-manifest'),
  suggest: payload => ipcRenderer.invoke('suggest', payload),
  resolve: payload => ipcRenderer.invoke('resolve', payload),
  generate: payload => ipcRenderer.invoke('generate', payload),
  openFile: file => ipcRenderer.invoke('open-file', file),
  openPreview: () => ipcRenderer.invoke('open-preview'),
  onDataReady: cb => ipcRenderer.on('data-ready', (_, d) => cb(d)),
  onDataError: cb => ipcRenderer.on('data-error', (_, msg) => cb(msg)),
});
