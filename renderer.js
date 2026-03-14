import * as pdfjsLib from "./node_modules/pdfjs-dist/build/pdf.mjs"

pdfjsLib.GlobalWorkerOptions.workerSrc =
  "./node_modules/pdfjs-dist/build/pdf.worker.mjs"

// ── Tab state ──
const tabs = [] // { id, name, path, pdf, scale, renderedScale, scrollRatio }
let activeTabId = null
let tabIdCounter = 0
let isFullscreen = false
const ZOOM_STEP = 0.25
const MIN_SCALE = 0.25
const MAX_SCALE = 5.0
let zoomDebounce = null

// ── DOM ──
const viewer = document.getElementById("viewer")
const pageContainer = document.getElementById("page-container")
const dropZone = document.getElementById("drop-zone")
const fileInput = document.getElementById("file-input")
const openBtn = document.getElementById("open-btn")
const zoomInBtn = document.getElementById("zoom-in")
const zoomOutBtn = document.getElementById("zoom-out")
const zoomFitBtn = document.getElementById("zoom-fit")
const zoomLevel = document.getElementById("zoom-level")
const pageInfo = document.getElementById("page-info")
const closeBtn = document.getElementById("close")
const minimizeBtn = document.getElementById("minimize")
const maximizeBtn = document.getElementById("maximize")
const fullscreenBtn = document.getElementById("fullscreen-btn")
const titlebar = document.getElementById("titlebar")
const floatingCapsule = document.getElementById("floating-capsule")
const tabsScroll = document.getElementById("tabs-scroll")
const tabAddBtn = document.getElementById("tab-add")
const tabsToggle = document.getElementById("tabs-toggle")
const tabBar = document.getElementById("tab-bar")
const capZoomIn = document.getElementById("cap-zoom-in")
const capZoomOut = document.getElementById("cap-zoom-out")
const capZoomLevel = document.getElementById("cap-zoom-level")
const capFit = document.getElementById("cap-fit")
const capPageInfo = document.getElementById("cap-page-info")
const capExit = document.getElementById("cap-exit-fs")
const capTabsToggle = document.getElementById("cap-tabs-toggle")
const capTabs = document.getElementById("cap-tabs")
const capTabsDivider = document.querySelector(".cap-tabs-divider")
const capAddTab = document.getElementById("cap-add-tab")
const pageJump = document.getElementById("page-jump")
const pageInput = document.getElementById("page-input")
const capPageJump = document.getElementById("cap-page-jump")
const capPageInput = document.getElementById("cap-page-input")
const minimap = document.getElementById("minimap")
const minimapPages = document.getElementById("minimap-pages")
const minimapViewport = document.getElementById("minimap-viewport")
const tabSwitcher = document.getElementById("tab-switcher")
const tabSwitcherList = document.getElementById("tab-switcher-list")

// ── Helpers ──
function activeTab() { return tabs.find((t) => t.id === activeTabId) }

function saveSession() {
  const session = {
    tabs: tabs.map((t) => ({ path: t.path, name: t.name })).filter((t) => t.path),
    activeIndex: tabs.findIndex((t) => t.id === activeTabId)
  }
  window.electronAPI.saveSession(session)
}

// ── Window controls ──
closeBtn.addEventListener("click", () => window.electronAPI.close())
minimizeBtn.addEventListener("click", () => window.electronAPI.minimize())
maximizeBtn.addEventListener("click", () => window.electronAPI.maximize())

// ── Tabs toggle ──
tabsToggle.addEventListener("click", () => {
  tabBar.classList.toggle("visible")
})
capTabsToggle.addEventListener("click", () => {
  capTabs.classList.toggle("visible")
  capTabsDivider.classList.toggle("visible")
})

// ── Open files ──
async function openViaDialog() {
  const results = await window.electronAPI.openFileDialog()
  if (!results) return
  for (const r of results) {
    await addTab(r.name, r.path, r.data)
  }
}

openBtn.addEventListener("click", openViaDialog)
tabAddBtn.addEventListener("click", openViaDialog)
capAddTab.addEventListener("click", openViaDialog)
fileInput.addEventListener("change", async (e) => {
  for (const file of e.target.files) {
    const buf = await file.arrayBuffer()
    await addTab(file.name, null, buf)
  }
  e.target.value = ""
})

// Drop zone
if (dropZone) {
  dropZone.addEventListener("click", openViaDialog)
}
viewer.addEventListener("dragover", (e) => {
  e.preventDefault()
  const dz = document.getElementById("drop-zone")
  if (dz) dz.classList.add("drag-over")
})
viewer.addEventListener("dragleave", () => {
  const dz = document.getElementById("drop-zone")
  if (dz) dz.classList.remove("drag-over")
})
viewer.addEventListener("drop", async (e) => {
  e.preventDefault()
  const dz = document.getElementById("drop-zone")
  if (dz) dz.classList.remove("drag-over")
  for (const file of e.dataTransfer.files) {
    if (file.type === "application/pdf") {
      const buf = await file.arrayBuffer()
      await addTab(file.name, null, buf)
    }
  }
})

// ── Tab management ──
async function addTab(name, filePath, buffer) {
  // Don't duplicate if same path already open
  if (filePath) {
    const existing = tabs.find((t) => t.path === filePath)
    if (existing) { switchTab(existing.id); return }
  }

  const data = buffer ? new Uint8Array(buffer) : null
  const pdf = data ? await pdfjsLib.getDocument({ data }).promise : null

  const id = ++tabIdCounter
  const tab = { id, name, path: filePath, pdf, scale: 1.0, renderedScale: 1.0, scrollRatio: 0 }
  tabs.push(tab)
  renderTabBar()
  await switchTab(id)
  saveSession()
}

function closeTab(id) {
  const idx = tabs.findIndex((t) => t.id === id)
  if (idx === -1) return
  tabs.splice(idx, 1)
  if (tabs.length === 0) {
    activeTabId = null
    pageContainer.innerHTML = ""
    minimapPages.innerHTML = ""
    minimap.classList.remove("visible")
    showDropZone()
    updateZoomDisplay()
    updatePageInfoDisplay("", "")
  } else if (activeTabId === id) {
    const newIdx = Math.min(idx, tabs.length - 1)
    switchTab(tabs[newIdx].id)
  }
  renderTabBar()
  saveSession()
}

async function switchTab(id) {
  // Save current tab scroll position
  const prev = activeTab()
  if (prev) {
    prev.scrollRatio = viewer.scrollHeight > 0 ? viewer.scrollTop / viewer.scrollHeight : 0
  }

  activeTabId = id
  const tab = activeTab()
  if (!tab || !tab.pdf) return

  hideDropZone()
  tab.renderedScale = tab.scale
  await renderPDF(tab)
  viewer.scrollTop = tab.scrollRatio * viewer.scrollHeight
  updateZoomDisplay()
  updatePageInfo()
  renderTabBar()
}

function renderTabBar() {
  tabsScroll.innerHTML = ""
  capTabs.innerHTML = ""
  for (const tab of tabs) {
    // Titlebar tab
    const el = document.createElement("div")
    el.className = "tab" + (tab.id === activeTabId ? " active" : "")
    el.innerHTML = `<span class="tab-name">${escHtml(tab.name)}</span><span class="tab-close">✕</span>`
    el.querySelector(".tab-name").addEventListener("click", () => switchTab(tab.id))
    el.querySelector(".tab-close").addEventListener("click", (e) => { e.stopPropagation(); closeTab(tab.id) })
    tabsScroll.appendChild(el)

    // Capsule tab
    const capEl = document.createElement("div")
    capEl.className = "cap-tab" + (tab.id === activeTabId ? " active" : "")
    capEl.textContent = tab.name
    capEl.addEventListener("click", () => switchTab(tab.id))
    capTabs.appendChild(capEl)
  }
}

function escHtml(s) { const d = document.createElement("div"); d.textContent = s; return d.innerHTML }

function showDropZone() {
  if (!document.getElementById("drop-zone")) {
    const dz = document.createElement("div")
    dz.id = "drop-zone"
    dz.innerHTML = '<div class="drop-content"><div class="drop-icon">📄</div><p>Drop a PDF here or click Open to get started</p></div>'
    dz.addEventListener("click", openViaDialog)
    pageContainer.appendChild(dz)
  }
}
function hideDropZone() {
  const dz = document.getElementById("drop-zone")
  if (dz) dz.remove()
}

// ── Zoom ──
zoomInBtn.addEventListener("click", () => setZoom(getScale() + ZOOM_STEP))
zoomOutBtn.addEventListener("click", () => setZoom(getScale() - ZOOM_STEP))
zoomFitBtn.addEventListener("click", () => fitWidth())
capZoomIn.addEventListener("click", () => setZoom(getScale() + ZOOM_STEP))
capZoomOut.addEventListener("click", () => setZoom(getScale() - ZOOM_STEP))
capFit.addEventListener("click", () => fitWidth())

function getScale() { const t = activeTab(); return t ? t.scale : 1.0 }

let accumulatedDelta = 0
viewer.addEventListener("wheel", (e) => {
  if (e.ctrlKey) {
    e.preventDefault()
    const raw = -e.deltaY
    const delta = raw * 0.008
    accumulatedDelta += delta
    const newScale = getScale() * (1 + accumulatedDelta)
    accumulatedDelta = 0
    setZoom(newScale)
  }
}, { passive: false })

function updateZoomDisplay() {
  const text = Math.round(getScale() * 100) + "%"
  zoomLevel.textContent = text
  capZoomLevel.textContent = text
}

function setZoom(newScale) {
  const tab = activeTab()
  if (!tab || !tab.pdf) return
  newScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, newScale))
  newScale = Math.round(newScale * 100) / 100
  if (newScale === tab.scale) return
  tab.scale = newScale
  updateZoomDisplay()

  const ratio = tab.scale / tab.renderedScale
  pageContainer.style.transform = `scale(${ratio})`
  pageContainer.style.transformOrigin = "top center"

  if (zoomDebounce) clearTimeout(zoomDebounce)
  zoomDebounce = setTimeout(() => {
    tab.renderedScale = tab.scale
    renderPDF(tab)
  }, 350)
}

function fitWidth() {
  const tab = activeTab()
  if (!tab || !tab.pdf) return
  tab.pdf.getPage(1).then((page) => {
    const vp = page.getViewport({ scale: 1 })
    setZoom((viewer.clientWidth - 80) / vp.width)
  })
}

// ── Render ──
async function renderPDF(tab) {
  const scrollRatio = viewer.scrollHeight > 0 ? viewer.scrollTop / viewer.scrollHeight : 0
  pageContainer.style.transform = ""
  pageContainer.innerHTML = ""

  for (let p = 1; p <= tab.pdf.numPages; p++) {
    const page = await tab.pdf.getPage(p)
    const vp = page.getViewport({ scale: tab.scale })
    const canvas = document.createElement("canvas")
    canvas.width = vp.width
    canvas.height = vp.height
    pageContainer.appendChild(canvas)
    await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise
  }
  viewer.scrollTop = scrollRatio * viewer.scrollHeight
  renderMinimap(tab)
}

// ── Page info ──
function updatePageInfoDisplay(text1, text2) {
  pageInfo.textContent = text1
  capPageInfo.textContent = text2 || text1
}

function updatePageInfo() {
  const tab = activeTab()
  if (!tab || !tab.pdf) return
  const canvases = pageContainer.querySelectorAll("canvas")
  const top = viewer.scrollTop + 100
  let cur = 1
  for (let i = 0; i < canvases.length; i++) {
    if (canvases[i].offsetTop - pageContainer.offsetTop <= top) cur = i + 1
  }
  const text = `Page ${cur} of ${tab.pdf.numPages}`
  updatePageInfoDisplay(text, text)
}
viewer.addEventListener("scroll", updatePageInfo)

// ── Fullscreen ──
fullscreenBtn.addEventListener("click", () => toggleFullscreen())
capExit.addEventListener("click", () => toggleFullscreen())

function toggleFullscreen() {
  isFullscreen = !isFullscreen
  document.body.classList.toggle("fullscreen", isFullscreen)
  window.electronAPI.toggleFullscreen()
  isFullscreen ? showCapsule() : hideCapsule()
  setTimeout(() => fitWidth(), 150)
}

let capsuleTimeout = null, titlebarTimeout = null
const HIDE_DELAY = 3000

function showTitlebar() { titlebar.classList.add("visible"); resetTitlebarTimer() }
function resetTitlebarTimer() {
  if (titlebarTimeout) clearTimeout(titlebarTimeout)
  titlebarTimeout = setTimeout(() => titlebar.classList.remove("visible"), HIDE_DELAY)
}
function showCapsule() { floatingCapsule.classList.add("visible"); resetCapsuleTimer() }
function hideCapsule() { floatingCapsule.classList.remove("visible"); if (capsuleTimeout) clearTimeout(capsuleTimeout) }
function resetCapsuleTimer() {
  if (capsuleTimeout) clearTimeout(capsuleTimeout)
  capsuleTimeout = setTimeout(() => floatingCapsule.classList.remove("visible"), HIDE_DELAY)
}

document.addEventListener("mousemove", () => { isFullscreen ? showCapsule() : showTitlebar() })
floatingCapsule.addEventListener("mouseenter", () => { if (capsuleTimeout) clearTimeout(capsuleTimeout) })
floatingCapsule.addEventListener("mouseleave", () => { if (isFullscreen) resetCapsuleTimer() })
titlebar.addEventListener("mouseenter", () => { if (titlebarTimeout) clearTimeout(titlebarTimeout) })
titlebar.addEventListener("mouseleave", () => resetTitlebarTimer())
showTitlebar()

// ── Tab switcher modal ──
let switcherOpen = false
let switcherIndex = 0

function openSwitcher(direction) {
  if (tabs.length < 2) return
  switcherOpen = true
  switcherIndex = tabs.findIndex((t) => t.id === activeTabId)
  moveSwitcher(direction)
  renderSwitcher()
  tabSwitcher.classList.add("visible")
}

function moveSwitcher(direction) {
  switcherIndex = (switcherIndex + direction + tabs.length) % tabs.length
  renderSwitcherSelection()
}

function commitSwitcher() {
  if (!switcherOpen) return
  switcherOpen = false
  tabSwitcher.classList.remove("visible")
  if (tabs[switcherIndex]) switchTab(tabs[switcherIndex].id)
}

function cancelSwitcher() {
  switcherOpen = false
  tabSwitcher.classList.remove("visible")
}

async function renderSwitcher() {
  tabSwitcherList.innerHTML = ""
  for (let i = 0; i < tabs.length; i++) {
    const tab = tabs[i]
    const item = document.createElement("div")
    item.className = "switcher-item" + (i === switcherIndex ? " selected" : "")
    item.dataset.index = i

    const thumb = document.createElement("div")
    thumb.className = "switcher-thumb"

    // Render first page thumbnail
    if (tab.pdf) {
      try {
        const page = await tab.pdf.getPage(1)
        const baseVp = page.getViewport({ scale: 1 })
        const scale = 100 / baseVp.width
        const vp = page.getViewport({ scale })
        const canvas = document.createElement("canvas")
        canvas.width = vp.width
        canvas.height = vp.height
        await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise
        thumb.appendChild(canvas)
      } catch { }
    }

    const name = document.createElement("div")
    name.className = "switcher-name"
    name.textContent = tab.name

    item.appendChild(thumb)
    item.appendChild(name)

    item.addEventListener("click", () => {
      switcherIndex = i
      commitSwitcher()
    })

    tabSwitcherList.appendChild(item)
  }
}

function renderSwitcherSelection() {
  const items = tabSwitcherList.querySelectorAll(".switcher-item")
  items.forEach((el, i) => {
    el.classList.toggle("selected", i === switcherIndex)
    if (i === switcherIndex) {
      el.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" })
    }
  })
}

// ── Keyboard shortcuts ──
document.addEventListener("keydown", (e) => {
  // Tab switcher: Ctrl+Tab / Ctrl+Shift+Tab
  if (e.ctrlKey && e.key === "Tab") {
    e.preventDefault()
    if (switcherOpen) {
      moveSwitcher(e.shiftKey ? -1 : 1)
    } else {
      openSwitcher(e.shiftKey ? -1 : 1)
    }
    return
  }

  // Cancel switcher on Escape
  if (e.key === "Escape" && switcherOpen) {
    e.preventDefault()
    cancelSwitcher()
    return
  }

  // Don't process other shortcuts while switcher is open
  if (switcherOpen) return

  // Zoom
  if (e.ctrlKey && e.key === "=") { e.preventDefault(); setZoom(getScale() + ZOOM_STEP) }
  if (e.ctrlKey && e.key === "-") { e.preventDefault(); setZoom(getScale() - ZOOM_STEP) }
  if (e.ctrlKey && e.key === "0") { e.preventDefault(); setZoom(1.0) }

  // File
  if (e.ctrlKey && e.key === "o") { e.preventDefault(); openViaDialog() }
  if (e.ctrlKey && e.key === "w") { e.preventDefault(); if (activeTabId) closeTab(activeTabId) }

  // Fullscreen
  if (e.key === "F11" || (e.ctrlKey && e.key === "f")) { e.preventDefault(); toggleFullscreen() }
  if (e.key === "Escape" && isFullscreen) { e.preventDefault(); toggleFullscreen() }

  // Ctrl+1 through Ctrl+9 for direct tab switch
  if (e.ctrlKey && e.key >= "1" && e.key <= "9") {
    e.preventDefault()
    const idx = parseInt(e.key) - 1
    if (idx < tabs.length) switchTab(tabs[idx].id)
  }

  // Ctrl+Up/Down for page snapping
  if (e.ctrlKey && e.key === "ArrowUp") { e.preventDefault(); jumpToAdjacentPage(-1) }
  if (e.ctrlKey && e.key === "ArrowDown") { e.preventDefault(); jumpToAdjacentPage(1) }
})

// Commit switcher when Ctrl is released
document.addEventListener("keyup", (e) => {
  if (switcherOpen && (e.key === "Control" || e.key === "Meta")) {
    commitSwitcher()
  }
})

// ── Page snapping ──
function getCurrentPageIndex() {
  const canvases = pageContainer.querySelectorAll("canvas")
  const viewMid = viewer.scrollTop + viewer.clientHeight / 2
  let cur = 0
  for (let i = 0; i < canvases.length; i++) {
    if (canvases[i].offsetTop - pageContainer.offsetTop <= viewMid) cur = i
  }
  return cur
}

function jumpToAdjacentPage(direction) {
  const tab = activeTab()
  if (!tab || !tab.pdf) return
  const canvases = pageContainer.querySelectorAll("canvas")
  if (canvases.length === 0) return

  const cur = getCurrentPageIndex()
  const target = Math.max(0, Math.min(canvases.length - 1, cur + direction))
  const canvas = canvases[target]

  // Center the page in the viewport
  const canvasCenter = canvas.offsetTop - pageContainer.offsetTop + canvas.height / 2
  const scrollTarget = canvasCenter - viewer.clientHeight / 2
  viewer.scrollTo({ top: Math.max(0, scrollTarget), behavior: "smooth" })
}

// ── Page jump ──
function setupPageJump(wrapper, input, infoSpan) {
  infoSpan.addEventListener("click", () => {
    const tab = activeTab()
    if (!tab || !tab.pdf) return
    wrapper.classList.add("editing")
    input.max = tab.pdf.numPages
    input.value = ""
    input.focus()
  })
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { goToPage(parseInt(input.value)); wrapper.classList.remove("editing") }
    if (e.key === "Escape") wrapper.classList.remove("editing")
    e.stopPropagation()
  })
  input.addEventListener("blur", () => wrapper.classList.remove("editing"))
}
setupPageJump(pageJump, pageInput, pageInfo)
setupPageJump(capPageJump, capPageInput, capPageInfo)

function goToPage(num) {
  const tab = activeTab()
  if (!tab || !tab.pdf || isNaN(num)) return
  num = Math.max(1, Math.min(tab.pdf.numPages, num))
  const canvases = pageContainer.querySelectorAll("canvas")
  if (canvases[num - 1]) canvases[num - 1].scrollIntoView({ behavior: "smooth", block: "start" })
}

// ── Session restore ──
window.electronAPI.onRestoreSession(async (session) => {
  for (const t of session.tabs) {
    const result = await window.electronAPI.readFile(t.path)
    if (result) await addTab(result.name, result.path, result.data)
  }
  if (session.activeIndex >= 0 && session.activeIndex < tabs.length) {
    switchTab(tabs[session.activeIndex].id)
  }
})

// ── Open from system (double-click / "open with") ──
window.electronAPI.onOpenFile(async (f) => {
  const result = await window.electronAPI.readFile(f.path)
  if (result) await addTab(result.name, result.path, result.data)
})

// ── Minimap ──
let minimapTimeout = null
const MINIMAP_WIDTH = 68 // inner width for thumbnails

function showMinimap() {
  if (!activeTab() || !activeTab().pdf) return
  minimap.classList.add("visible")
  resetMinimapTimer()
}
function hideMinimapDelayed() {
  if (minimapTimeout) clearTimeout(minimapTimeout)
  minimapTimeout = setTimeout(() => minimap.classList.remove("visible"), 2000)
}
function resetMinimapTimer() {
  if (minimapTimeout) clearTimeout(minimapTimeout)
  minimapTimeout = setTimeout(() => minimap.classList.remove("visible"), 2000)
}

minimap.addEventListener("mouseenter", () => {
  if (minimapTimeout) clearTimeout(minimapTimeout)
})
minimap.addEventListener("mouseleave", () => hideMinimapDelayed())

// Show minimap on scroll
viewer.addEventListener("scroll", () => {
  showMinimap()
  updateMinimapViewport()
})

async function renderMinimap(tab) {
  minimapPages.innerHTML = ""
  if (!tab || !tab.pdf) return

  for (let p = 1; p <= tab.pdf.numPages; p++) {
    const page = await tab.pdf.getPage(p)
    const baseVp = page.getViewport({ scale: 1 })
    const scale = MINIMAP_WIDTH / baseVp.width
    const vp = page.getViewport({ scale })

    const canvas = document.createElement("canvas")
    canvas.width = vp.width
    canvas.height = vp.height
    canvas.dataset.page = p
    minimapPages.appendChild(canvas)

    const ctx = canvas.getContext("2d")
    await page.render({ canvasContext: ctx, viewport: vp }).promise

    canvas.addEventListener("click", () => {
      const mainCanvases = pageContainer.querySelectorAll("canvas")
      if (mainCanvases[p - 1]) {
        mainCanvases[p - 1].scrollIntoView({ behavior: "smooth", block: "start" })
      }
    })
  }
  updateMinimapViewport()
}

function updateMinimapViewport() {
  const tab = activeTab()
  if (!tab || !tab.pdf) return

  const mainCanvases = pageContainer.querySelectorAll("canvas")
  const thumbCanvases = minimapPages.querySelectorAll("canvas")
  if (mainCanvases.length === 0 || thumbCanvases.length === 0) return

  // Figure out which portion of the document is visible
  const viewTop = viewer.scrollTop
  const viewBottom = viewTop + viewer.clientHeight
  const totalHeight = viewer.scrollHeight

  if (totalHeight === 0) return

  // Map to minimap coordinates
  const minimapTotalHeight = minimapPages.scrollHeight
  const ratio = minimapTotalHeight / totalHeight

  const vpTop = viewTop * ratio
  const vpHeight = Math.max(8, (viewBottom - viewTop) * ratio)

  minimapViewport.style.top = (minimapPages.offsetTop + vpTop) + "px"
  minimapViewport.style.height = vpHeight + "px"

  // Highlight active page thumbnails
  const scrollMid = viewTop + viewer.clientHeight / 2
  let activePage = 0
  for (let i = 0; i < mainCanvases.length; i++) {
    if (mainCanvases[i].offsetTop - pageContainer.offsetTop <= scrollMid) activePage = i
  }
  thumbCanvases.forEach((c, i) => {
    c.classList.toggle("minimap-active", i === activePage)
  })
}
