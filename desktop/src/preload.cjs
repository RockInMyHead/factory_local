const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('__activate', (key) => {
  return ipcRenderer.invoke('activate-key', key);
});

contextBridge.exposeInMainWorld('__startApp', () => {
  ipcRenderer.send('start-app');
});
