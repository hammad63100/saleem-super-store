// ─── Barcode label sheets (feature pack: label printing) ────────────────────
// Renders a printable A4 sheet of product labels (name + price + EAN-13) and
// sends it to the printer or saves it as PDF, exactly like receipts.
import { BrowserWindow, dialog } from 'electron'
import { getDb } from '../db/connection'
import { getSettings } from './settings'
import { ean13Svg } from '../../shared/ean13'

export interface LabelProduct {
  productId: number
  name: string
  sku: string
  retailPrice: number
  barcode: string
  barcodeKind: string
}

/** Product data for label printing; requires an assigned barcode. */
export function getLabelProduct(productId: number): LabelProduct {
  const row = getDb()
    .prepare('SELECT id, name, sku, retail_price FROM products WHERE id = ?')
    .get(productId) as { id: number; name: string; sku: string; retail_price: number } | undefined
  if (!row) throw new Error('Product not found.')
  const bc = getDb()
    .prepare("SELECT barcode, kind FROM barcodes WHERE product_id = ? ORDER BY CASE kind WHEN 'external' THEN 0 ELSE 1 END, id LIMIT 1")
    .get(productId) as { barcode: string; kind: string } | undefined
  if (!bc) {
    throw new Error(
      'This product has no barcode yet. Open the product and add or generate one before printing labels.'
    )
  }
  return {
    productId: row.id,
    name: row.name,
    sku: row.sku,
    retailPrice: row.retail_price,
    barcode: bc.barcode,
    barcodeKind: bc.kind
  }
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** A4 sheet, 48×26 mm labels, 4 × 10 per page with cut-friendly spacing. */
export function buildLabelSheetHtml(p: LabelProduct, copies: number): string {
  const s = getSettings()
  const n = Math.max(1, Math.min(Math.floor(copies), 200))
  const svg = ean13Svg(p.barcode, { height: 58, moduleWidth: 2, quiet: 7, showText: false, fontSize: 0 })
  const label = `
      <div class="label">
        <div class="label-head">
          <span class="store">${esc(s.storeName)}</span>
          <span class="price">${esc(s.currency)} ${p.retailPrice.toFixed(2)}</span>
        </div>
        <div class="name">${esc(p.name.length > 34 ? p.name.slice(0, 33) + '…' : p.name)}</div>
        <div class="bars">${svg}</div>
        <div class="code mono">${esc(p.barcode)}</div>
      </div>`
  return `<!doctype html>
<html><head><meta charset="utf-8">
<style>
  @page { size: A4; margin: 8mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: 'Segoe UI', Tahoma, sans-serif; }
  .sheet { display: flex; flex-wrap: wrap; align-content: flex-start; }
  .label {
    width: 46mm; height: 25mm; margin: 1mm;
    border: 0.2mm dashed #bbb; padding: 1.6mm 2mm;
    display: flex; flex-direction: column; justify-content: space-between;
    page-break-inside: avoid; break-inside: avoid;
  }
  .label-head { display: flex; justify-content: space-between; font-size: 7.5pt; }
  .store { color: #444; font-weight: 600; }
  .price { font-weight: 700; font-size: 9pt; }
  .name { font-size: 8pt; font-weight: 600; white-space: nowrap; overflow: hidden; }
  .bars { text-align: center; }
  .bars svg { width: 34mm; height: auto; }
  .code { text-align: center; font-size: 8pt; letter-spacing: 1px; }
  .mono { font-family: 'Consolas', monospace; }
</style></head>
<body><div class="sheet">${label.repeat(n)}</div></body></html>`
}

export async function printLabelSheet(
  productId: number,
  copies: number,
  opts: { pdf?: boolean } = {}
): Promise<{ ok: boolean; pdfPath?: string }> {
  const product = getLabelProduct(productId)
  const html = buildLabelSheetHtml(product, copies)
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } })
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    if (opts.pdf) {
      const pdf = await win.webContents.printToPDF({ printBackground: true, pageSize: 'A4' })
      const suggested = `labels-${product.sku.replace(/[^A-Za-z0-9_-]+/g, '_')}-${product.barcode}.pdf`
      const { canceled, filePath } = await dialog.showSaveDialog({
        title: 'Save label sheet PDF',
        defaultPath: suggested,
        filters: [{ name: 'PDF', extensions: ['pdf'] }]
      })
      if (canceled || !filePath) return { ok: false }
      const fs = await import('node:fs/promises')
      await fs.writeFile(filePath, pdf)
      return { ok: true, pdfPath: filePath }
    }
    const settings = getSettings()
    await win.webContents.print({
      printBackground: true,
      silent: Boolean(settings.printerName),
      deviceName: settings.printerName || undefined
    })
    return { ok: true }
  } finally {
    win.destroy()
  }
}
