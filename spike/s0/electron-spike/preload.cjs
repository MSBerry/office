const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('s0Host', {
  loadSampleData: (name) => ipcRenderer.invoke('s0:load-sample-data', name),
  saveFormulaResult: (workbookData) => ipcRenderer.invoke('s0:save-formula-result', workbookData),
  getMemoryMB: () => ipcRenderer.invoke('s0:memory-mb'),
  reportDone: (report) => ipcRenderer.invoke('s0:report-done', report),
});
