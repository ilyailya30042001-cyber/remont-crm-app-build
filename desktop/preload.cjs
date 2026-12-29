// Мост между интерфейсом и Windows: цвет заголовка окна, показ окна, мигание на панели задач
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  platform: process.platform,
  versions: { electron: process.versions.electron, chrome: process.versions.chrome },
  setTitleBar: (color, symbol) => ipcRenderer.send('titlebar', { color, symbol }),
  show: () => ipcRenderer.send('show'),
  attention: (count) => ipcRenderer.send('attention', count || 0),
  openPrint: (url) => ipcRenderer.invoke('open-print', url),
  onNavigate: (fn) => ipcRenderer.on('navigate', (_e, route) => fn(route)),
});
