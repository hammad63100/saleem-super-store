// ─── Electron main entry: window, security, idle lock, lifecycle ───────────
import { app, BrowserWindow, Menu, nativeImage, shell } from 'electron'
import { join } from 'node:path'
import { bootstrapDatabase, registerIpc } from './ipc'
import { getSettings } from './services/settings'
import * as auth from './services/auth'
import { stopScheduledBackups } from './services/backup'
import { LOGO_DATA_URI } from '../shared/logo'

let mainWindow: BrowserWindow | null = null
app.setName('Saleem Super Store')

function getMainWindow(): BrowserWindow | null {
  return mainWindow
}

// ── Dev-only screenshot harness (used for automated visual QA under xvfb) ──
async function runScreenshotHarness(win: BrowserWindow): Promise<void> {
  const dir = process.env.SSS_SCREENSHOTS
  if (!dir) return
  const { mkdirSync, writeFileSync } = await import('node:fs')
  mkdirSync(dir, { recursive: true })
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const shot = async (name: string): Promise<void> => {
    const img = await win.webContents.capturePage()
    writeFileSync(join(dir, `${name}.png`), img.toPNG())
    console.log(`[screenshots] saved ${name}.png`)
  }
  const js = (code: string): Promise<unknown> => win.webContents.executeJavaScript(code).catch((e) => console.error(e))

  await sleep(1500) // first run: demo seed + login screen render
  await shot('00-login-brand') // login screen with the store logo

  // Fill the login form (first run: create admin), submit it
  await js(`(() => {
    const setV = (el, v) => {
      const s = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
      s.call(el, v)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }
    const inputs = [...document.querySelectorAll('.login-card input')]
    if (!inputs.length) return 'no login form'
    const text = inputs.find((i) => i.type === 'text')
    const passwords = inputs.filter((i) => i.type === 'password')
    if (text) setV(text, 'saleem')
    setV(passwords[0], 'demo1234')
    if (passwords[1]) setV(passwords[1], 'demo1234')
    const btn = [...document.querySelectorAll('.login-card button')].find((b) => b.type === 'submit')
    btn.click()
    return 'submitted'
  })()`)
  await sleep(2000)

  const nav = async (page: string, name: string, extra: string | null = null): Promise<void> => {
    await js(`window.__sssNav && window.__sssNav('${page}')`)
    await sleep(900)
    if (extra) {
      await js(extra)
      await sleep(700)
    }
    await shot(name)
  }

  await nav('home', '01-dashboard')
  const scanOnce = (code: string): string => `(() => {
    const scan = document.querySelector('.scan-box input')
    const setV = (el, v) => {
      const s = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
      s.call(el, v)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }
    setV(scan, '${code}')
    scan.closest('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })()`
  await nav('pos', '02-pos')
  await nav('pos', '03-pos-cart', [scanOnce('8001234500016'), scanOnce('8001234500115'), scanOnce('8001234500115')].join(';\n'))
  // Full end-to-end checkout: exact cash → checkout → receipt modal
  await js(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('Exact cash')); b && b.click() })()`)
  await sleep(400)
  await js(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('Checkout')); b && b.click() })()`)
  await sleep(1500)
  await shot('04-receipt-modal')
  await js(`(() => { const b = [...document.querySelectorAll('.modal button')].find((x) => x.textContent.includes('New sale')); b && b.click() })()`)
  await sleep(600)
  await nav('pos', '05-pos-search', `(() => {
    const setV = (el, v) => {
      const s = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
      s.call(el, v)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }
    const search = [...document.querySelectorAll('.pos input')].find((i) => i.placeholder && i.placeholder.includes('Manual search'))
    setV(search, 'rice')
  })()`)
  await nav('products', '06-products')
  await nav('inventory', '07-inventory-ledger')
  await nav('sales', '08-sales-history')

  // ── Phase 2/3 pages ──
  // Purchases: open the GRN list tab
  await nav('purchases', '10-purchases-grn', `(() => {
    const t = [...document.querySelectorAll('.tab')].find((x) => x.textContent.includes('Goods receipts'))
    t && t.click()
  })()`)
  // Purchases: new PO modal with lines
  await nav('purchases', '11-po-form', `(() => {
    const t = [...document.querySelectorAll('.tab')].find((x) => x.textContent.includes('Orders'))
    t && t.click()
  })()`)
  await js(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('New purchase order')); b && b.click() })()`)
  await sleep(600)
  await shot('11-po-form')
  await js(`(() => { const b = [...document.querySelectorAll('.modal .modal-foot button')].find((x) => x.textContent === 'Cancel'); b && b.click() })()`)
  await sleep(300)

  // Suppliers: ledger modal of the supplier with the largest payable
  await nav('suppliers', '12-suppliers')
  await js(`(() => { const b = [...document.querySelectorAll('table button')].find((x) => x.textContent === 'Ledger'); b && b.click() })()`)
  await sleep(700)
  await shot('13-supplier-ledger')
  await js(`(() => { const b = [...document.querySelectorAll('.modal .x')][0]; b && b.click() })()`)
  await sleep(300)

  // Customers: ledger modal
  await nav('customers', '14-customers')
  await js(`(() => { const b = [...document.querySelectorAll('table button')].find((x) => x.textContent === 'Ledger'); b && b.click() })()`)
  await sleep(700)
  await shot('15-customer-ledger')
  await js(`(() => { const b = [...document.querySelectorAll('.modal .x')][0]; b && b.click() })()`)
  await sleep(300)

  // Shifts: active shift with drawer movements

  // Employees: payroll tab
  await nav('employees', '17-employees', `(() => {
    const t = [...document.querySelectorAll('.tab')].find((x) => x.textContent.includes('Payroll'))
    t && t.click()
  })()`)

  await nav('expenses', '18-expenses')

  // Reports: default view, then switch to the P&L report
  await nav('reports', '19-reports')
  await js(`(() => {
    const sel = document.querySelector('.page-toolbar select')
    if (!sel) return 'no select'
    const setSel = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set
    setSel.call(sel, 'profit-loss')
    sel.dispatchEvent(new Event('input', { bubbles: true }))
    sel.dispatchEvent(new Event('change', { bubbles: true }))
    return 'switched to ' + sel.value
  })()`)
  await sleep(1200)
  await shot('20-report-pl')

  await nav('settings', '09-settings')

  // ── Feature pack: barcode label printing modal ──
  await nav('products', '21-labels-page')
  await js(`(() => { const b = [...document.querySelectorAll('table button')].find((x) => x.textContent.includes('Labels')); b && b.click() })()`)
  await sleep(900)
  await shot('22-label-modal')
  await js(`(() => { const b = [...document.querySelectorAll('.modal .modal-foot button')].find((x) => x.textContent === 'Cancel'); b && b.click() })()`)
  await sleep(300)

  // ── Feature pack: camera / photo scanner modal + E2E decode proof ──
  await nav('pos', '23-scan-entry')
  await js(`(() => { const b = [...document.querySelectorAll('.scan-box button')].find((x) => x.textContent.includes('Scan')); b && b.click() })()`)
  await sleep(900)
  await shot('24-scan-modal')
  // Render our own EAN-13 label and decode it through the very same ZXing
  // reader path the camera loop uses — full pipeline proof inside the app.
  const decoded = (await js(`(async () => {
    const svg = window.__sssEan13Svg('8001234500016')
    const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
    try {
      const code = await window.__sssDecodeImage(url)
      return 'DECODED:' + code
    } catch (e) {
      return 'DECODE_FAILED:' + (e && e.message ? e.message : e)
    }
  })()`)) as string
  console.log(`[e2e] camera-pipeline decode of self-rendered label → ${decoded}`)
  // Push the decoded code through the REAL UI path (same as a camera hit):
  // fill the modal's manual field + submit → beep, last-scan chip, cart line.
  await js(`(() => {
    const setV = (el, v) => {
      const s = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
      s.call(el, v)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }
    const input = [...document.querySelectorAll('.scan-stage input')].find((i) => i.placeholder && i.placeholder.includes('type the code'))
    if (!input) return 'no manual field'
    setV(input, '${decoded.startsWith('DECODED:') ? decoded.slice(8) : ''}')
    input.closest('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    return 'submitted'
  })()`)
  await sleep(900)
  await shot('25-scan-modal-decoded')
  await js(`(() => { const b = [...document.querySelectorAll('.modal .modal-foot button')].find((x) => x.textContent === 'Close'); b && b.click() })()`)
  await sleep(500)
  await shot('26-pos-after-scan')

  // ── Feature pack: salesperson login (restricted view) ──
  await js(`(() => { const b = [...document.querySelectorAll('.lock-btn')].find((x) => x.textContent.includes('Lock session')); b && b.click() })()`)
  await sleep(1200)
  await shot('27-login-roles')
  await js(`(() => {
    const setV = (el, v) => {
      const s = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
      s.call(el, v)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }
    const inputs = [...document.querySelectorAll('.login-card input')]
    if (!inputs.length) return 'no login form'
    const text = inputs.find((i) => i.type === 'text')
    const passwords = inputs.filter((i) => i.type === 'password')
    if (text) setV(text, 'bilal')
    setV(passwords[0], 'bilal123')
    const btn = [...document.querySelectorAll('.login-card button')].find((b) => b.type === 'submit')
    btn.click()
    return 'submitted bilal'
  })()`)
  await sleep(2200)
  await shot('28-salesperson-pos')
  await nav('sales', '29-salesperson-sales')

  console.log('[screenshots] done')
  app.quit()
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    backgroundColor: '#f4f5f7',
    title: 'Saleem Super Store',
    icon: nativeImage.createFromDataURL(LOGO_DATA_URI),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false
    }
  })

  mainWindow.on('ready-to-show', () => mainWindow?.show())

  // External links open in the system browser, never inside the app.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  // Idle lock (PRD SYS-03)
  setInterval(() => {
    const minutes = getSettings().idleLockMinutes
    if (mainWindow && auth.shouldLock(minutes)) {
      if (auth.isAuthenticated()) auth.logout()
      mainWindow.webContents.send('app:locked')
    }
  }, 15_000)

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  if (process.env.SSS_SCREENSHOTS) {
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        if (mainWindow) void runScreenshotHarness(mainWindow)
      }, 1000)
    })
  }
}

function buildMenu(): void {
  const isDev = Boolean(process.env.ELECTRON_RENDERER_URL)
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: 'File',
      submenu: [
        {
          label: 'Lock Session',
          accelerator: 'CmdOrCtrl+L',
          click: () => {
            if (auth.isAuthenticated()) auth.logout()
            mainWindow?.webContents.send('app:locked')
          }
        },
        { type: 'separator' },
        { label: 'Quit', accelerator: 'CmdOrCtrl+Q', role: 'quit' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        ...(isDev ? [{ role: 'toggleDevTools' as const }] : []),
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'About Saleem Super Store',
          click: () => {
            void import('electron').then(({ dialog }) => {
              dialog
                .showMessageBox({
                  type: 'info',
                  title: 'About',
                  message: 'Saleem Super Store — Retail Management & POS',
                  detail:
                    'Saleem Super Store — Retail Management & POS\nOffline desktop application. Full v1 (Phases 1–4): POS, inventory, purchasing, credit, shifts, payroll, accounting, reports, backups and launch readiness.\nData is stored locally on this computer.'
                })
                .catch(() => undefined)
            })
          }
        }
      ]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

// Single instance lock — one POS terminal per database.
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(() => {
    if (process.platform === 'win32') app.setAppUserModelId('com.saleemsuperstore.pos')
    bootstrapDatabase()
    registerIpc({ getMainWindow })
    buildMenu()
    createWindow()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
}

app.on('window-all-closed', () => {
  stopScheduledBackups()
  app.quit()
})

process.on('exit', () => stopScheduledBackups())
