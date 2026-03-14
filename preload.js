const { contextBridge, ipcRenderer } = require("electron")

contextBridge.exposeInMainWorld("electronAPI", {
  close: () => ipcRenderer.send("close"),
  maximize: () => ipcRenderer.send("maximize"),
  minimize: () => ipcRenderer.send("minimize"),
  toggleFullscreen: () => ipcRenderer.send("toggle-fullscreen"),
  openFileDialog: () => ipcRenderer.invoke("open-file-dialog"),
  readFile: (path) => ipcRenderer.invoke("read-file", path),
  saveSession: (session) => ipcRenderer.send("save-session", session),
  onRestoreSession: (cb) => ipcRenderer.on("restore-session", (_e, s) => cb(s)),
  onOpenFile: (cb) => ipcRenderer.on("open-file-from-system", (_e, f) => cb(f))
})
