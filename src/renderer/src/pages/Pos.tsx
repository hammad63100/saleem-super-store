// ─── Point of Sale (PRD POS-01..POS-09) ─────────────────────────────────────
// Draft cart starts automatically with the first scan or manual selection.
// Repeat scans bump quantity; checkout commits atomically and prints only
// after a successful commit.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../lib/api'
import { fmtMoney, fmtQty } from '../lib/format'
import { Modal, toast } from '../components/ui'
import ScanModal from '../components/ScanModal'
import PosCustomer from '../components/PosCustomer'
import { useScannerWedge } from '../lib/scanner'
import { beepOk, beepErr } from '../lib/beep'
import type { Product, SaleDetail, HeldCart, CartLineInput, UserRole, Customer } from '../lib/types'

interface CartLine {
  productId: number
  name: string
  sku: string
  unit: string
  qty: number
  unitPrice: number
  discount: number
  taxRate: number
  stock: number
  override: boolean
  overrideReason?: string
}

interface PayRow {
  method: 'cash' | 'card' | 'bank' | 'wallet' | 'credit'
  amount: number
  reference: string
}

function newCartToken(): string {
  return crypto.randomUUID()
}

function r2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

export default function Pos(props: { role?: UserRole }): React.ReactElement {
  const [cartToken, setCartToken] = useState(newCartToken)
  const [checkingOut, setCheckingOut] = useState(false)
  const checkoutPending = useRef(false)
  const [lines, setLines] = useState<CartLine[]>([])
  const [scanValue, setScanValue] = useState('')
  const [searchValue, setSearchValue] = useState('')
  const [products, setProducts] = useState<Product[]>([])
  const [productsLoading, setProductsLoading] = useState(true)
  const [productsError, setProductsError] = useState<string | null>(null)
  const [invoiceDiscount, setInvoiceDiscount] = useState(0)
  const [payRows, setPayRows] = useState<PayRow[]>([{ method: 'cash', amount: 0, reference: '' }])
  const [customerName, setCustomerName] = useState('')
  const [customerList, setCustomerList] = useState<Customer[]>([])
  const [customerId, setCustomerId] = useState(0)
  const [held, setHeld] = useState<HeldCart[]>([])
  const [heldOpen, setHeldOpen] = useState(false)
  const [lastSale, setLastSale] = useState<SaleDetail | null>(null)
  const [overrideAsk, setOverrideAsk] = useState<{ line: CartLine; newPrice: number } | null>(null)
  const [overrideReason, setOverrideReason] = useState('')
  const [belowCostAsk, setBelowCostAsk] = useState<string | null>(null)
  const [cameraOpen, setCameraOpen] = useState(false)
  const scanRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let active = true
    api
      .listProducts('', true)
      .then((list) => {
        if (active) setProducts(list)
      })
      .catch((err: Error) => {
        if (active) setProductsError(err.message)
      })
      .finally(() => {
        if (active) setProductsLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  const visibleProducts = useMemo(() => {
    const query = searchValue.trim().toLocaleLowerCase()
    if (!query) return products
    return products.filter((p) =>
      [p.name, p.sku, p.brand ?? '', p.categoryName ?? '', ...p.barcodes].some((value) =>
        value.toLocaleLowerCase().includes(query)
      )
    )
  }, [products, searchValue])

  const refreshHeld = useCallback((): void => {
    api.heldList().then(setHeld).catch(() => undefined)
  }, [])
  useEffect(refreshHeld, [refreshHeld])
  const refreshCustomers = useCallback(async (): Promise<void> => {
    const list = await api.customersList()
    setCustomerList(list.filter(c => c.isActive === 1))
  }, [])

  useEffect(() => {
    api.customersList().then((list) => setCustomerList(list.filter((c) => c.isActive === 1))).catch(() => undefined)
  }, [])

  // ── Cart helpers ──
  const addProduct = useCallback((p: Product, qty = 1): void => {
    setLines((prev) => {
      const existing = prev.find((l) => l.productId === p.id)
      if (existing) {
        return prev.map((l) => (l.productId === p.id ? { ...l, qty: r2(l.qty + qty) } : l))
      }
      return [
        ...prev,
        {
          productId: p.id,
          name: p.name,
          sku: p.sku,
          unit: p.baseUnit,
          qty,
          unitPrice: p.retailPrice,
          discount: 0,
          taxRate: p.taxRate ?? 0,
          stock: p.stockOnHand,
          override: false
        }
      ]
    })
    if (!cameraOpen) scanRef.current?.focus()
  }, [cameraOpen])

  // POS-01/02: barcode scan creates the draft; repeats bump quantity.
  // Shared by the scan box, the camera modal and the hardware-scanner wedge.
  const addByCode = useCallback(
    (code: string): void => {
      const c = code.trim()
      if (!c) return
      api
        .findByBarcode(c)
        .then((p) => {
          if (!p) {
            beepErr()
            toast(`Unknown barcode "${c}" — no product is mapped to it.`, 'err')
            return
          }
          if (!p.isActive) {
            beepErr()
            toast(`${p.name} is inactive and cannot be sold.`, 'err')
            return
          }
          beepOk()
          addProduct(p)
        })
        .catch((err: Error) => {
          beepErr()
          toast(err.message, 'err')
        })
        .finally(() => {
          setScanValue('')
        })
    },
    [addProduct]
  )

  const handleScan = (e: React.FormEvent): void => {
    e.preventDefault()
    addByCode(scanValue)
  }

  // Hardware USB/Bluetooth scanners type their code very fast and end with
  // Enter — captured anywhere on this screen, not only inside the scan box.
  useScannerWedge({ onScan: addByCode })

  // POS-03: manual selection by name/SKU/barcode/category
  const handleSearch = (e: React.ChangeEvent<HTMLInputElement>): void => {
    setSearchValue(e.target.value)
  }

  const setQty = (productId: number, qty: number): void => {
    if (!Number.isFinite(qty) || qty <= 0) return
    setLines((prev) =>
      prev.map((l) =>
        l.productId === productId ? { ...l, qty: r2(qty), override: l.override || false } : l
      )
    )
  }

  const setPrice = (line: CartLine, price: number): void => {
    setLines((prev) =>
      prev.map((l) => (l.productId === line.productId ? { ...l, unitPrice: r2(price) } : l))
    )
  }

  const setDiscount = (productId: number, discount: number): void => {
    setLines((prev) =>
      prev.map((l) => (l.productId === productId ? { ...l, discount: r2(Math.max(discount, 0)) } : l))
    )
  }

  const removeLine = (productId: number): void => {
    setLines((prev) => prev.filter((l) => l.productId !== productId))
  }

  // ── Totals (mirror of main-process calculation, for display) ──
  const subtotal = useMemo(() => r2(lines.reduce((s, l) => s + Math.max(l.qty * l.unitPrice - l.discount, 0), 0)), [lines])
  const discountCapped = Math.min(r2(invoiceDiscount || 0), subtotal)
  const taxable = useMemo(() => {
    if (subtotal <= 0) return 0
    return r2(subtotal - discountCapped)
  }, [subtotal, discountCapped])
  const taxEstimate = useMemo(() => {
    if (subtotal <= 0) return 0
    let t = 0
    for (const l of lines) {
      const lineTaxable = Math.max(l.qty * l.unitPrice - l.discount, 0)
      const share = lineTaxable / subtotal
      t += Math.max(lineTaxable - discountCapped * share, 0) * (l.taxRate / 100)
    }
    return r2(t)
  }, [lines, subtotal, discountCapped])
  const total = useMemo(() => r2(taxable + taxEstimate), [taxable, taxEstimate])
  const paid = useMemo(() => r2(payRows.filter(p => p.method !== 'credit').reduce((s, p) => s + (p.amount || 0), 0)), [payRows])
  const credit = r2(payRows.filter(p => p.method === 'credit').reduce((s, p) => s + (p.amount || 0), 0))
  const due = r2(Math.max(total - paid - credit, 0))
  const change = r2(Math.max(paid - total, 0))
  const hasOverride = lines.some((l) => l.override)

  // POS-05/06: atomic checkout with duplicate-submission prevention
  const doCheckout = (belowCostConfirmed: boolean): void => {
    if (checkoutPending.current) return
    checkoutPending.current = true
    setCheckingOut(true)
    const request = {
      cartToken,
      lines: lines.map<CartLineInput>((l) => ({
        productId: l.productId,
        qty: l.qty,
        unit: l.unit,
        unitPrice: l.unitPrice,
        discount: l.discount,
        overrideReason: l.override ? l.overrideReason ?? '' : null,
        belowCostConfirmed
      })),
      payments: payRows.filter((p) => p.amount > 0).map((p) => ({ method: p.method, amount: r2(p.amount), reference: p.reference || null })),
      invoiceDiscount: discountCapped,
      cashReceived: payRows.find((p) => p.method === 'cash')?.amount ?? 0,
      customerName: customerName.trim() || null,
      notes: null,
      customerId: customerId || null,
      employeeId: null
    }
    api
      .checkout(request)
      .then((sale) => {
        setLastSale(sale)
        setCartToken(newCartToken())
        void refreshCustomers().catch((err: Error) => toast(err.message, 'err'))
        // New draft cart starts automatically after checkout (POS-01)
        setLines([])
        setPayRows([{ method: 'cash', amount: 0, reference: '' }])
        setInvoiceDiscount(0)
        setCustomerName('')
        setCustomerId(0)
        scanRef.current?.focus()
      })
      .catch((err: Error & { code?: string }) => {
        if (err.code === 'BELOW_COST') {
          setBelowCostAsk(err.message)
          return
        }
        toast(err.message, 'err')
      })
      .finally(() => { checkoutPending.current = false; setCheckingOut(false) })
  }

  const startCheckout = (): void => {
    if (checkingOut) return
    if (!lines.length) {
      toast('Cart is empty.', 'err')
      return
    }
    const paying = payRows.filter((p) => p.amount > 0)
    if (!paying.length) {
      toast('Enter the payment amount first.', 'err')
      return
    }
    const credit = payRows.filter((p) => p.method === 'credit').reduce((s, p) => s + p.amount, 0)
    if (credit > 0 && !customerId) {
      toast('Credit sales require an identified customer — pick one from the customer list.', 'err')
      return
    }
    doCheckout(false)
  }

  // POS-08: hold / resume / cancel drafts
  const hold = (): void => {
    if (!lines.length) {
      toast('Nothing to hold — cart is empty.', 'err')
      return
    }
    api
      .holdCart(
        lines.map((l) => ({ productId: l.productId, qty: l.qty, unit: l.unit, unitPrice: l.unitPrice, discount: l.discount })),
        customerName.trim() || null
      )
      .then(() => {
        toast('Cart held. Stock is not reserved — it is re-checked at checkout.', 'ok')
        setLines([])
        setCustomerName('')
        setCustomerId(0)
        setPayRows([{ method: 'cash', amount: 0, reference: '' }])
        refreshHeld()
      })
      .catch((err: Error) => toast(err.message, 'err'))
  }

  const resume = (saleId: number): void => {
    api
      .heldResume(saleId)
      .then(async (cartLines) => {
        const restored: CartLine[] = []
        for (const c of cartLines) {
          const p = await api.getProduct(c.productId).catch(() => null)
          if (!p) continue
          const existing = restored.find((l) => l.productId === c.productId)
          if (existing) existing.qty = r2(existing.qty + c.qty)
          else
            restored.push({
              productId: c.productId,
              name: p.name,
              sku: p.sku,
              unit: c.unit || p.baseUnit,
              qty: c.qty,
              unitPrice: c.unitPrice,
              discount: c.discount,
              taxRate: p.taxRate ?? 0,
              stock: p.stockOnHand,
              override: r2(c.unitPrice) !== r2(p.retailPrice)
            })
        }
        setLines(restored)
        setHeldOpen(false)
        toast('Held cart resumed. Availability is re-checked at checkout.', 'ok')
      })
      .catch((err: Error) => toast(err.message, 'err'))
  }

  // Keyboard shortcuts: F2 checkout, F4 hold
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (document.querySelector('.modal-backdrop')) return
      if (e.key === 'F2') {
        e.preventDefault()
        startCheckout()
      }
      if (e.key === 'F4') {
        e.preventDefault()
        hold()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  useEffect(() => {
    if (!cameraOpen) scanRef.current?.focus()
  }, [cameraOpen])

  return (
    <div className="pos">
      <div className="pos-left">
        <div className="scan-box">
          <form style={{ display: 'flex', flex: 1, gap: 10 }} onSubmit={handleScan}>
            <input
              ref={scanRef}
              className="input mono"
              placeholder="Scan barcode — matching product is added automatically…"
              value={scanValue}
              onChange={(e) => setScanValue(e.target.value)}
              autoFocus
            />
            <button className="btn" type="button" onClick={() => setCameraOpen(true)} title="Camera / photo barcode scan">
              📷 Scan
            </button>
            <button className="btn primary" type="submit">
              Add
            </button>
          </form>
        </div>

        <div className="catalog-section">
          <div className="pos-section-header">
            <div>
              <div className="pos-section-title">Product catalogue</div>
              <div className="pos-section-caption">Select a product or scan its barcode to add it to the invoice.</div>
            </div>
            <span className="chip neutral">
              {productsLoading ? 'Loading…' : `${visibleProducts.length} of ${products.length} products`}
            </span>
          </div>
          <input
            className="input"
            style={{ width: '100%' }}
            placeholder="Filter products by name, SKU, barcode or category…"
            value={searchValue}
            onChange={handleSearch}
          />
          <div className="search-results" style={{ marginTop: 8 }}>
            {productsLoading ? (
              <div className="empty">Loading products…</div>
            ) : productsError ? (
              <div className="empty">Could not load products: {productsError}</div>
            ) : visibleProducts.length > 0 ? (
              visibleProducts.map((p) => (
                <button key={p.id} className="search-result" onClick={() => addProduct(p)}>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--ink-faint)' }}>
                    {p.sku}
                  </span>
                  <span style={{ fontWeight: 600 }}>{p.name}</span>
                  <span style={{ color: 'var(--ink-faint)', fontSize: 12 }}>
                    {fmtQty(p.stockOnHand)} {p.baseUnit} in stock
                  </span>
                  <span className="price">{fmtMoney(p.retailPrice)}</span>
                </button>
              ))
            ) : (
              <div className="empty">
                {searchValue.trim() ? 'No matching products.' : 'No active products found.'}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="pos-right">
        <div className="cart">
          <header className="cart-titlebar">
            <div>
              <h2>Sales invoice</h2>
              <span className="invoice-count">{lines.length} {lines.length === 1 ? 'product' : 'products'}</span>
            </div>
            <div className="invoice-amount"><span>Invoice total</span><strong>{fmtMoney(total)}</strong></div>
          </header>
          <PosCustomer customers={customerList} customerId={customerId} name={customerName} credit={credit} admin={props.role === 'admin'} onSelect={(id, name) => { setCustomerId(id); setCustomerName(name) }} onRefresh={refreshCustomers} />
          <div className="cart-head">
            <span>Item</span>
            <span>Qty</span>
            <span>Price</span>
            <span>Disc.</span>
            <span>Total</span>
            <span />
          </div>
          <div className="cart-body">
            {lines.length === 0 ? (
              <div className="invoice-empty">
                <strong>No items yet</strong>
                <span>Scan a barcode or choose a product from the catalogue.</span>
              </div>
            ) : (
              lines.map((l) => (
                <div className="cart-line" key={l.productId}>
                  <div className="name">
                    <div className="nm">{l.name}</div>
                    <div className="meta">
                      {l.sku} · {l.unit} · stock {fmtQty(l.stock)}
                      {l.taxRate > 0 ? ` · tax ${l.taxRate}%` : ''}
                      {l.override ? ' · price override' : ''}
                    </div>
                  </div>
                  <input
                    className="input qty-input"
                    type="number"
                    step="0.001"
                    min="0"
                    value={l.qty}
                    onChange={(e) => setQty(l.productId, Number(e.target.value))}
                  />
                  <input
                    className="input price-input"
                    type="number"
                    step="0.01"
                    min="0"
                    value={l.unitPrice}
                    onChange={(e) => setPrice(l, Number(e.target.value))}
                    onBlur={() => {
                      if (r2(l.unitPrice) !== l.unitPrice) setPrice(l, l.unitPrice)
                      if (!l.override) {
                        // fetch original price to compare
                        api
                          .getProduct(l.productId)
                          .then((p) => {
                            if (r2(p.retailPrice) !== r2(l.unitPrice)) setOverrideAsk({ line: l, newPrice: l.unitPrice })
                          })
                          .catch(() => undefined)
                      }
                    }}
                  />
                  <input
                    className="input price-input"
                    type="number"
                    step="0.01"
                    min="0"
                    value={l.discount}
                    onChange={(e) => setDiscount(l.productId, Number(e.target.value))}
                    title="Line discount amount"
                  />
                  <div className="line-total">{fmtMoney(Math.max(l.qty * l.unitPrice - l.discount, 0))}</div>
                  <button className="rm" title="Remove line" onClick={() => removeLine(l.productId)}>
                    ✕
                  </button>
                </div>
              ))
            )}
          </div>

          <div className="invoice-breakdown" aria-label="Order summary">
            <div className="trow">
              <span>Subtotal</span>
              <span>{fmtMoney(subtotal)}</span>
            </div>
            <div className="trow">
              <span>Invoice discount</span>
              <span>
                <input
                  className="input price-input"
                  type="number"
                  min="0"
                  step="0.01"
                  value={invoiceDiscount || 0}
                  aria-label="Invoice discount"
                  onChange={(e) => setInvoiceDiscount(Number(e.target.value))}
                  style={{ textAlign: 'right' }}
                />
              </span>
            </div>
            <div className="trow">
              <span>Tax (est.)</span>
              <span>{fmtMoney(taxEstimate)}</span>
            </div>
          </div>
        </div>

        <div className="pay-box">
          <div className="payment-title">
            <h3>Payment</h3>
          </div>
          {payRows.map((p, i) => (
            <div key={i} className="invoice-payment-row">
              <select
                className="select"
                value={p.method}
                onChange={(e) => {
                  const method = e.target.value as PayRow['method']
                  setPayRows((prev) => prev.map((row, j) => (j === i ? { ...row, method } : row)))
                }}
                aria-label="Payment method"
              >
                <option value="cash">Cash</option>
                <option value="card">Card</option>
                <option value="bank">Bank trf</option>
                <option value="wallet">Wallet</option>
                <option value="credit">Credit</option>
              </select>
              <input
                className="input price-input"
                type="number"
                min="0"
                step="0.01"
                placeholder="0.00"
                aria-label="Payment amount"
                value={p.amount || ''}
                onChange={(e) =>
                  setPayRows((prev) => prev.map((row, j) => (j === i ? { ...row, amount: Number(e.target.value) } : row)))
                }
              />
              <input
                className="input"
                placeholder="Reference"
                value={p.reference}
                onChange={(e) =>
                  setPayRows((prev) => prev.map((row, j) => (j === i ? { ...row, reference: e.target.value } : row)))
                }
                aria-label="Payment reference"
              />
              {payRows.length > 1 ? (
                <button className="btn small ghost" onClick={() => setPayRows((prev) => prev.filter((_, j) => j !== i))}>
                  ✕
                </button>
              ) : null}
            </div>
          ))}
          <div className="invoice-payment-actions">
            <button className="btn small" onClick={() => setPayRows((prev) => [...prev, { method: 'cash', amount: 0, reference: '' }])}>
              + Add split
            </button>
            <button className="btn small" onClick={() => setPayRows([{ method: 'cash', amount: total, reference: '' }])}>
              Exact cash
            </button>
          <button className="btn small invoice-credit" disabled={!lines.length || !customerId || checkingOut} onClick={() => {
            const payments = payRows.filter(p => p.method !== 'credit' && p.amount > 0)
            const remaining = r2(Math.max(total - payments.reduce((sum, p) => sum + p.amount, 0), 0))
            setPayRows([...payments, ...(remaining > 0 ? [{ method: 'credit' as const, amount: remaining, reference: '' }] : [])])
          }}>Pay later / Udhaar</button>
          </div>
          <div className="trow" style={{ fontSize: 14 }}>
            <span>Received now / Remaining</span>
            <span style={{ fontWeight: 600 }}>
              {fmtMoney(paid)} / {due > 0 ? fmtMoney(due) : '0.00'}
            </span>
          </div>
          {credit > 0 && <div className="trow credit-due"><span>Pay later / Udhaar</span><strong>{fmtMoney(credit)}</strong></div>}
          {change > 0 ? (
            <div className="trow" style={{ fontSize: 15, color: 'var(--ok)', fontWeight: 700 }}>
              <span>Change to return</span>
              <span>{fmtMoney(change)}</span>
            </div>
          ) : null}
          <div className="invoice-checkout-actions">
            <button className="btn primary" style={{ padding: '12px' }} onClick={startCheckout} disabled={!lines.length || checkingOut}>
              Checkout <kbd>F2</kbd>
            </button>
            <button className="btn" style={{ padding: '12px' }} onClick={hold} disabled={!lines.length}>
              Hold cart <kbd>F4</kbd>
            </button>
            <button className="btn" onClick={() => setHeldOpen(true)}>
              Resume held ({held.length})
            </button>
            <button
              className="btn"
              onClick={() => {
                setLines([])
                setPayRows([{ method: 'cash', amount: 0, reference: '' }])
                setInvoiceDiscount(0)
                setCustomerName('')
                setCustomerId(0)
              }}
              disabled={!lines.length}
            >
              Clear draft
            </button>
          </div>
          {hasOverride ? (
            <div style={{ marginTop: 10 }}>
              <span className="chip warn">Price override in cart — a reason is required at checkout</span>
            </div>
          ) : null}
        </div>
      </div>

      {/* ── Held carts modal ── */}
      {heldOpen ? (
        <Modal title="Held carts" onClose={() => setHeldOpen(false)} wide>
          {held.length === 0 ? (
            <div className="empty">No held carts right now.</div>
          ) : (
            <table className="grid">
              <thead>
                <tr>
                  <th>Cart</th>
                  <th>Items</th>
                  <th className="num">Value</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {held.map((h) => (
                  <tr key={h.saleId}>
                    <td>{h.label}</td>
                    <td>{h.itemCount}</td>
                    <td className="num">{fmtMoney(h.total)}</td>
                    <td style={{ textAlign: 'right' }}>
                      <button className="btn small primary" onClick={() => resume(h.saleId)}>
                        Resume
                      </button>{' '}
                      <button
                        className="btn small"
                        onClick={() =>
                          api
                            .heldCancel(h.saleId)
                            .then(() => {
                              refreshHeld()
                              toast('Held cart cancelled.', 'ok')
                            })
                            .catch((err: Error) => toast(err.message, 'err'))
                        }
                      >
                        Cancel
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Modal>
      ) : null}

      {/* ── Price override reason (PRD: logged admin overrides) ── */}
      {overrideAsk ? (
        <Modal
          title="Price override — reason required"
          onClose={() => {
            setOverrideAsk(null)
            setOverrideReason('')
          }}
          footer={
            <>
              <button
                className="btn"
                onClick={() => {
                  api
                    .getProduct(overrideAsk.line.productId)
                    .then((p) => {
                      setLines((prev) =>
                        prev.map((l) => (l.productId === p.id ? { ...l, unitPrice: p.retailPrice, override: false } : l))
                      )
                    })
                    .finally(() => {
                      setOverrideAsk(null)
                      setOverrideReason('')
                    })
                }}
              >
                Revert to retail price
              </button>
              <button
                className="btn primary"
                disabled={!overrideReason.trim()}
                onClick={() => {
                  setLines((prev) =>
                    prev.map((l) =>
                      l.productId === overrideAsk.line.productId
                        ? { ...l, override: true, overrideReason: overrideReason.trim() }
                        : l
                    )
                  )
                  setOverrideAsk(null)
                  setOverrideReason('')
                }}
              >
                Keep override
              </button>
            </>
          }
        >
          <p style={{ marginTop: 0, fontSize: 13.5 }}>
            You changed the price of <b>{overrideAsk.line.name}</b> to <b>{fmtMoney(overrideAsk.newPrice)}</b>. Enter
            the reason — it is stored in the audit trail with your name and time.
          </p>
          <input
            className="input"
            autoFocus
            value={overrideReason}
            onChange={(e) => setOverrideReason(e.target.value)}
            placeholder="e.g. Owner approved special price for regular customer"
          />
        </Modal>
      ) : null}

      {/* ── Below-cost confirmation (PRD checkout exceptions) ── */}
      {belowCostAsk ? (
        <Modal
          title="Sale below cost"
          onClose={() => setBelowCostAsk(null)}
          footer={
            <>
              <button className="btn" onClick={() => setBelowCostAsk(null)}>
                Cancel sale
              </button>
              <button
                className="btn danger"
                onClick={() => {
                  setBelowCostAsk(null)
                  doCheckout(true)
                }}
              >
                Confirm &amp; proceed
              </button>
            </>
          }
        >
          <p style={{ marginTop: 0 }}>{belowCostAsk}</p>
          <p style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>
            The override and reason will be recorded in the audit trail.
          </p>
        </Modal>
      ) : null}

      {/* ── Camera / photo barcode scanner ── */}
      {cameraOpen ? <ScanModal onCode={addByCode} onClose={() => setCameraOpen(false)} /> : null}

      {/* ── Success + receipt (print only after commit) ── */}
      {lastSale ? <ReceiptModal sale={lastSale} onClose={() => setLastSale(null)} /> : null}
    </div>
  )
}

function ReceiptModal(props: { sale: SaleDetail; onClose: () => void }): React.ReactElement {
  const { sale } = props
  const [html, setHtml] = useState('')
  useEffect(() => {
    api
      .receiptHtml(sale.id)
      .then(setHtml)
      .catch(() => setHtml(''))
  }, [sale.id])
  return (
    <Modal
      title={`Invoice ${sale.invoiceNo} — completed`}
      onClose={props.onClose}
      wide
      footer={
        <>
          <button
            className="btn"
            onClick={() =>
              api
                .saveReceiptPdf(sale.id)
                .then((r) => (r.ok ? toast('Receipt PDF saved.', 'ok') : toast('PDF cancelled.', 'info')))
                .catch((err: Error) => toast(err.message, 'err'))
            }
          >
            Save PDF
          </button>
          <button
            className="btn primary"
            onClick={() =>
              api
                .printReceipt(sale.id)
                .then(() => toast('Receipt sent to printer.', 'ok'))
                .catch((err: Error) => toast(`${err.message} — use “Save PDF” as a fallback.`, 'err'))
            }
          >
            🖨 Print receipt
          </button>
          <button className="btn" onClick={props.onClose}>
            New sale
          </button>
        </>
      }
    >
      <div className="row">
        <div style={{ flex: 1.1 }}>
          <table className="grid">
            <tbody>
              <tr>
                <td>Invoice</td>
                <td className="mono">{sale.invoiceNo}</td>
              </tr>
              <tr>
                <td>Items</td>
                <td>{sale.lines.length}</td>
              </tr>
              <tr>
                <td>Subtotal</td>
                <td className="num">{fmtMoney(sale.subtotal)}</td>
              </tr>
              <tr>
                <td>Discount</td>
                <td className="num">{fmtMoney(sale.discountTotal)}</td>
              </tr>
              <tr>
                <td>Tax</td>
                <td className="num">{fmtMoney(sale.taxTotal)}</td>
              </tr>
              <tr>
                <td>
                  <b>Total</b>
                </td>
                <td className="num">
                  <b>{fmtMoney(sale.total)}</b>
                </td>
              </tr>
              {sale.payments.map((p) => (
                <tr key={p.id}>
                  <td>Paid — {p.method}</td>
                  <td className="num">{fmtMoney(p.amount)}</td>
                </tr>
              ))}
              {sale.changeDue && sale.changeDue > 0 ? (
                <tr>
                  <td>Change</td>
                  <td className="num">{fmtMoney(sale.changeDue)}</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <div style={{ flex: 1 }}>
          <iframe className="receipt-frame" title="Receipt preview" srcDoc={html} />
        </div>
      </div>
    </Modal>
  )
}
