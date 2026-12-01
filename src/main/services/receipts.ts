// ─── Receipts: 58/80mm thermal + A4 layouts, reprint, PDF (PRD POS-07, POS-09)
import { BrowserWindow, dialog } from 'electron'
import { getDb } from '../db/connection'
import { getSale } from './pos'
import { getSettings } from './settings'
import { LOGO_DATA_URI } from '../../shared/logo'
import type { SaleDetail } from '../../shared/types'

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function fmtMoney(n: number): string {
  return n.toFixed(2)
}

function paperWidthMm(paper: string): number {
  if (paper === 'thermal58') return 58
  if (paper === 'a4') return 210
  return 80
}

/** Logo width on paper: scaled per format so it stays crisp and centered. */
function logoWidthMm(paper: string): number {
  if (paper === 'thermal58') return 30
  if (paper === 'a4') return 44
  return 36
}

export function buildReceiptHtml(sale: SaleDetail, opts: { duplicate?: boolean } = {}): string {
  const s = getSettings()
  const currency = s.currency
  const paper = s.receiptPaper
  const isA4 = paper === 'a4'
  const widthMm = paperWidthMm(paper)
  const isHeld = sale.status === 'held'
  const title = isHeld ? 'HELD DRAFT (NOT AN INVOICE)' : opts.duplicate ? 'DUPLICATE RECEIPT' : 'SALES RECEIPT'

  const rows = sale.lines
    .map(
      (l, index) => `
      <tr class="line">
        <td class="serial">${index + 1}</td>
        <td class="item-name">${esc(l.name)}</td>
        <td class="right">${l.qty}</td>
        <td class="right">${fmtMoney(l.unitPrice)}</td>
        <td class="right">${fmtMoney(l.lineTotal)}</td>
      </tr>`
    )
    .join('')

  const paymentRows = sale.payments
    .map((p) => `<tr><td>${esc(p.method.toUpperCase())}</td><td class="right">${fmtMoney(p.amount)}</td></tr>`)
    .join('')

  return `<!doctype html>
<html><head><meta charset="utf-8">
<style>
  @page { size: ${widthMm}mm auto; margin: 3mm; }
  * { box-sizing: border-box; }
  body {
    font-family: 'Segoe UI', Tahoma, sans-serif;
    ${isA4 ? 'font-size: 13px; padding: 12mm;' : 'font-size: 12px;'}
    color: #000; width: 100%; margin: 0 auto;
  }
  @media screen { body { max-width: ${widthMm}mm; padding: ${isA4 ? '12mm' : '3mm'}; } }
  .store { text-align: center; }
  .store-logo { display: block; margin: 0 auto 4px; }
  .store h1 { font-size: ${isA4 ? '20px' : '16px'}; margin: 4px 0; }
  .store p { margin: 2px 0; font-size: 11px; }
  .title { text-align: center; font-weight: bold; margin: 8px 0 4px; ${opts.duplicate ? 'color:#a33;' : ''} letter-spacing: 1px; }
  .meta-table { width: 100%; border-collapse: collapse; font-size: 11px; margin-bottom: 6px; }
  .meta-table td { padding: 1px 0; }
  table.items { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: ${isA4 ? '12px' : paper === 'thermal58' ? '8px' : '10px'}; }
  .items th { padding: 4px 1px; border-top: 1px solid #000; border-bottom: 1px solid #000; font-weight: 700; text-align: left; white-space: nowrap; }
  .items td { padding: 3px 1px; border-bottom: 1px dashed #bbb; vertical-align: middle; }
  .items .item-name { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .items .serial { color: #555; text-align: center; }
  .items .quantity { text-align: center; white-space: nowrap; }
  .items th:first-child { text-align: center; }
  .items th:nth-child(3), .items td:nth-child(3) { text-align: center; }
  .items th:nth-child(2), .items td:nth-child(2) { padding-left: 4px; padding-right: 4px; }
  .items .right { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .items tr { break-inside: avoid; }
  .items thead { display: table-header-group; }
  .right { text-align: right; }
  table.totals { width: 100%; border-collapse: collapse; margin-top: 6px; }
  table.totals td { padding: 2px 0; }
  table.totals .grand td { border-top: 1px solid #000; border-bottom: 1px double #000; font-weight: bold; padding-top: 4px; font-size: 14px; }
  .footer { text-align: center; margin-top: 10px; font-size: 11px; color: #333; }
  .dupe { text-align:center; font-size: 10px; color: #a33; margin-top: 2px; }
  ${isA4 ? '.items, table.totals, .meta-table { font-size: 13px; }' : ''}
</style></head>
<body>
  <div class="store">
    <img class="store-logo" src="${LOGO_DATA_URI}" alt="${esc(s.storeName)}" style="width:${logoWidthMm(paper)}mm" />
    <h1>${esc(s.storeName)}</h1>
    <p>${esc(s.storeAddress)}</p>
    ${s.storePhone ? `<p>Phone: ${esc(s.storePhone)}</p>` : ''}
  </div>
  <div class="title">*** ${title} ***</div>
  ${opts.duplicate ? '<div class="dupe">DUPLICATE — ORIGINAL ISSUED ' + esc(new Date(sale.createdAt).toLocaleString()) + '</div>' : ''}
  <table class="meta-table">
    <tr><td>Invoice #:</td><td class="right">${esc(sale.invoiceNo)}</td></tr>
    <tr><td>Date:</td><td class="right">${esc(new Date(sale.createdAt).toLocaleString())}</td></tr>
    <tr><td>Operator:</td><td class="right">${esc(sale.createdBy || 'admin')}</td></tr>
    ${sale.customerName ? `<tr><td>Customer:</td><td class="right">${esc(sale.customerName)}</td></tr>` : ''}
  </table>
  <table class="items" aria-label="Invoice items">
    <colgroup><col style="width:8%"><col style="width:44%"><col style="width:10%"><col style="width:18%"><col style="width:20%"></colgroup>
    <thead><tr><th scope="col">S.No</th><th scope="col">Product name</th><th scope="col" class="right">Qty</th><th scope="col" class="right">Price</th><th scope="col" class="right">Total</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <table class="totals">
    <tr><td>Subtotal</td><td class="right">${fmtMoney(sale.subtotal)}</td></tr>
    ${sale.discountTotal > 0 ? `<tr><td>Discount</td><td class="right">− ${fmtMoney(sale.discountTotal)}</td></tr>` : ''}
    ${sale.taxTotal > 0 ? `<tr><td>Tax</td><td class="right">${fmtMoney(sale.taxTotal)}</td></tr>` : ''}
    <tr class="grand"><td>TOTAL (${esc(currency)})</td><td class="right">${fmtMoney(sale.total)}</td></tr>
    ${paymentRows}
    ${sale.changeDue && sale.changeDue > 0 ? `<tr><td>Change</td><td class="right">${fmtMoney(sale.changeDue)}</td></tr>` : ''}
  </table>
  <div class="footer">${esc(s.receiptFooter)}</div>
</body></html>`
}

export async function printReceipt(saleId: number, opts: { duplicate?: boolean; pdf?: boolean } = {}): Promise<{ ok: boolean; pdfPath?: string }> {
  const sale = getSale(saleId)
  if (sale.status !== 'completed') throw new Error('Only completed invoices can be printed.')
  const settings = getSettings()
  const html = buildReceiptHtml(sale, { duplicate: opts.duplicate })

  const win = new BrowserWindow({
    show: false,
    webPreferences: { offscreen: true }
  })
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    const isA4 = settings.receiptPaper === 'a4'
    const widthMm = paperWidthMm(settings.receiptPaper)
    // Measure at the actual printable width, after the logo and fonts have loaded.
    // BrowserWindow's default viewport is much wider than a thermal paper roll.
    const heightMm = isA4 ? 297 : await win.webContents.executeJavaScript(`
      (async () => {
        await document.fonts.ready;
        await Promise.all(Array.from(document.images, img => img.decode().catch(() => {})));
        document.body.style.width = '${widthMm - 6}mm';
        document.body.style.maxWidth = 'none';
        document.body.style.padding = '0';
        document.body.style.display = 'flow-root';
        const height = Math.max(10, Math.ceil(document.body.getBoundingClientRect().height * 25.4 / 96 + 7));
        const style = document.createElement('style');
        style.textContent = '@page { size: ${widthMm}mm ' + height + 'mm; margin: 3mm; }';
        document.head.appendChild(style);
        return height;
      })()
    `) as number
    if (opts.pdf) {
      const suggested = `${sale.invoiceNo.replace(/[^A-Za-z0-9_-]+/g, '_')}${opts.duplicate ? '_duplicate' : ''}.pdf`
      const pdf = await win.webContents.printToPDF({
        printBackground: true,
        preferCSSPageSize: !isA4,
        // Electron expects custom printToPDF dimensions in inches.
        pageSize: isA4 ? 'A4' : { width: widthMm / 25.4, height: heightMm / 25.4 }
      })
      const { canceled, filePath } = await dialog.showSaveDialog({
        title: 'Save receipt PDF',
        defaultPath: suggested,
        filters: [{ name: 'PDF', extensions: ['pdf'] }]
      })
      if (canceled || !filePath) return { ok: false }
      const fs = await import('node:fs/promises')
      await fs.writeFile(filePath, pdf)
      return { ok: true, pdfPath: filePath }
    }
    await new Promise<void>((resolve, reject) => {
      win.webContents.print({
        printBackground: true,
        silent: Boolean(settings.printerName),
        deviceName: settings.printerName || undefined,
        // Physical printing uses microns, unlike printToPDF's inches.
        pageSize: isA4 ? 'A4' : { width: widthMm * 1000, height: heightMm * 1000 },
        ...(isA4 ? {} : { margins: { marginType: 'none' as const } })
      }, (success, failureReason) => {
        if (success) resolve()
        else reject(new Error(failureReason || 'Receipt printing failed.'))
      })
    })
    return { ok: true }
  } finally {
    win.destroy()
  }
}

export async function getPrintersAsync(): Promise<string[]> {
  const win = BrowserWindow.getAllWindows()[0]
  if (!win) return []
  const printers = await win.webContents.getPrintersAsync()
  return printers.map((p) => p.name)
}

export function invoiceCountToday(): number {
  const today = new Date().toISOString().slice(0, 10)
  const row = getDb()
    .prepare(
      `SELECT COUNT(*) AS c FROM sales WHERE status='completed' AND created_at >= ?`
    )
    .get(today) as { c: number }
  return row.c
}
