const { app, BrowserWindow, ipcMain, dialog } = require("electron")
const path = require("path")
const fs = require("fs")

let win
const SESSION_FILE = path.join(app.getPath("userData"), "session.json")

// Handle file passed via CLI or file association (e.g. "open with")
let fileToOpen = null
const cliFile = process.argv.find((arg) => arg.endsWith(".pdf"))
if (cliFile && fs.existsSync(cliFile)) {
  fileToOpen = path.resolve(cliFile)
}

function createWindow() {
  win = new BrowserWindow({
    width: 1000,
    height: 800,
    frame: false,
    backgroundColor: "#00000000",
    backgroundMaterial: "mica",
    webPreferences: {
      preload: path.join(__dirname, "preload.js")
    }
  })

  win.loadFile("index.html")

  win.webContents.on("did-finish-load", () => {
    // Send saved session + any CLI file
    const session = loadSession()
    if (fileToOpen) {
      // Add CLI file to session if not already there
      if (!session.tabs.find((t) => t.path === fileToOpen)) {
        session.tabs.push({ path: fileToOpen, name: path.basename(fileToOpen) })
      }
      session.activeIndex = session.tabs.findIndex((t) => t.path === fileToOpen)
    }
    if (session.tabs.length > 0) {
      win.webContents.send("restore-session", session)
    }
  })
}

function loadSession() {
  try {
    if (fs.existsSync(SESSION_FILE)) {
      return JSON.parse(fs.readFileSync(SESSION_FILE, "utf-8"))
    }
  } catch { }
  return { tabs: [], activeIndex: 0 }
}

ipcMain.on("close", () => win.close())
ipcMain.on("maximize", () => {
  win.isMaximized() ? win.unmaximize() : win.maximize()
})
ipcMain.on("minimize", () => win.minimize())
ipcMain.on("toggle-fullscreen", () => win.setFullScreen(!win.isFullScreen()))

ipcMain.handle("open-file-dialog", async () => {
  const result = await dialog.showOpenDialog(win, {
    filters: [{ name: "PDF Files", extensions: ["pdf"] }],
    properties: ["openFile", "multiSelections"]
  })
  if (result.canceled || result.filePaths.length === 0) return null
  return result.filePaths.map((fp) => ({
    path: fp,
    name: path.basename(fp),
    data: fs.readFileSync(fp).buffer
  }))
})

ipcMain.handle("read-file", async (_e, filePath) => {
  try {
    const data = fs.readFileSync(filePath)
    return { data: data.buffer, name: path.basename(filePath), path: filePath }
  } catch {
    return null
  }
})

ipcMain.on("save-session", (_e, session) => {
  try {
    fs.writeFileSync(SESSION_FILE, JSON.stringify(session), "utf-8")
  } catch { }
})

// Windows: handle second-instance with file arg (single instance lock)
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on("second-instance", (_e, argv) => {
    const file = argv.find((a) => a.endsWith(".pdf"))
    if (file && fs.existsSync(file)) {
      win.webContents.send("open-file-from-system", {
        path: path.resolve(file),
        name: path.basename(file)
      })
    }
    if (win.isMinimized()) win.restore()
    win.focus()
  })

  app.whenReady().then(createWindow)
}
