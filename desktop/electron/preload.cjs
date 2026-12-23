const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('phonDesktop', {
  isElectron: true,
  getConfig: () => ipcRenderer.invoke('phon:get-config'),
  openExternal: (url) => ipcRenderer.invoke('phon:open-external', url),
  listWindows: () => ipcRenderer.invoke('phon:list-windows'),
});
