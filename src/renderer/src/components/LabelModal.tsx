// ─── Barcode label printing modal (feature pack) ────────────────────────────
// Live EAN-13 preview rendered with the shared encoder, copy count, print to
// printer or save as PDF (A4 label sheets, 4×10 labels per page).
import React, { useMemo, useState } from 'react'
import { Modal, toast } from './ui'
import { api } from '../lib/api'
import { ean13Svg, isValidEan13 } from '../lib/ean13'
import type { Product } from '../lib/types'

export default function LabelModal(props: {
  product: Product
  currency: string
  storeName: string
  onClose: () => void
}): React.ReactElement {
  const { product } = props
  const [copies, setCopies] = useState(20)
  const barcode = product.barcode ?? product.barcodes[0] ?? ''
  const svg = useMemo(
    () => (isValidEan13(barcode) ? ean13Svg(barcode, { height: 56, moduleWidth: 2 }) : ''),
    [barcode]
  )

  const footer = (
    <>
      <button className="btn" onClick={props.onClose}>
        Cancel
      </button>
      <button
        className="btn"
        disabled={!svg}
        onClick={() => {
          api
            .labelPdf(product.id, copies)
            .then((r) => (r.ok ? toast('Label sheet PDF saved.', 'ok') : toast('PDF cancelled.', 'info')))
            .catch((err: Error) => toast(err.message, 'err'))
        }}
      >
        Save PDF
      </button>
      <button
        className="btn primary"
        disabled={!svg}
        onClick={() => {
          api
            .labelPrint(product.id, copies)
            .then(() => toast('Label sheet sent to printer.', 'ok'))
            .catch((err: Error) => toast(`${err.message} — use “Save PDF” as a fallback.`, 'err'))
        }}
      >
        🖨 Print labels
      </button>
    </>
  )

  return (
    <Modal title={`Barcode labels — ${product.name}`} onClose={props.onClose} footer={footer}>
      {!svg ? (
        <div className="empty">
          This product has no valid EAN-13 barcode yet. Open the product and add or generate one first.
        </div>
      ) : (
        <div className="label-modal">
          <div className="label-preview">
            <div className="lp-head">
              <span className="lp-store">{props.storeName}</span>
              <span className="lp-price">
                {props.currency} {product.retailPrice.toFixed(2)}
              </span>
            </div>
            <div className="lp-name">{product.name}</div>
            <div
              className="lp-bars"
              // SVG built by our own encoder from validated EAN-13 digits only
              dangerouslySetInnerHTML={{ __html: svg }}
            />
            <div className="lp-code mono">{barcode}</div>
          </div>
          <div className="label-config">
            <div className="field">
              <label>Copies of this label (max 200, A4: 40 per sheet)</label>
              <input
                className="input"
                type="number"
                min={1}
                max={200}
                value={copies}
                onChange={(e) => setCopies(Math.max(1, Math.min(200, Math.floor(Number(e.target.value) || 1))))}
              />
            </div>
            <p style={{ fontSize: 12.5, color: 'var(--ink-soft)', margin: '6px 0 0' }}>
              Sheets are printed at <b>46 × 25 mm</b> per label (4 columns × 10 rows per A4 page) with a dashed
              cut guide, the store name and the retail price.
            </p>
          </div>
        </div>
      )}
    </Modal>
  )
}
