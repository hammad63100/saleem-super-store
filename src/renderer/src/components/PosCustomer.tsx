import React, { useEffect, useId, useState } from 'react'
import { api } from '../lib/api'
import { fmtMoney } from '../lib/format'
import { Modal, toast } from './ui'
import type { Customer, CustomerLedger } from '../lib/types'

export default function PosCustomer(props: {
  customers: Customer[]; customerId: number; name: string; credit: number; admin: boolean
  onSelect: (id: number, name: string) => void; onRefresh: () => Promise<void>
}): React.ReactElement {
  const [query, setQuery] = useState('')
  const [listOpen, setListOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const listId = useId()
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [address, setAddress] = useState('')
  const [busy, setBusy] = useState(false)
  const [ledger, setLedger] = useState<CustomerLedger | null>(null)
  const [amount, setAmount] = useState('')
  const customer = props.customers.find(c => c.id === props.customerId)
  const matches = props.customers.filter(c => `${c.name} ${c.code} ${c.phone || ''}`.toLowerCase().includes(query.toLowerCase()))
  useEffect(() => { setQuery(''); setPhone(''); setListOpen(false) }, [props.customerId])
  useEffect(() => {
    if (listOpen) document.getElementById(listId + '-' + activeIndex)?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex, listOpen, listId])
  const selectCustomer = (c?: Customer): void => {
    props.onSelect(c?.id || 0, c?.name || '')
    setQuery('')
    setListOpen(false)
  }
  const openLedger = async (): Promise<void> => {
    if (!customer) return
    try { setLedger(await api.customerLedger(customer.id)) } catch (e) { toast((e as Error).message, 'err') }
  }
  const save = async (e: React.FormEvent, customerName = name): Promise<void> => {
    e.preventDefault()
    if (busy) return
    const existing = props.customers.find(c => phone.trim() && (c.phone || '').replace(/\D/g, '') === phone.replace(/\D/g, ''))
    if (existing) { props.onSelect(existing.id, existing.name); setCreating(false); toast('Existing customer selected by phone number.', 'info'); return }
    setBusy(true)
    try {
      const saved = await api.saveCustomer({ name: customerName.trim(), phone: phone.trim() || null, address: creating ? address.trim() || null : null, openingBalance: 0, creditLimit: null, notes: null, isActive: true })
      props.onSelect(saved.id, saved.name)
      setCreating(false)
      await props.onRefresh()
      toast('Customer saved and selected.', 'ok')
    } catch (e) { toast((e as Error).message, 'err') } finally { setBusy(false) }
  }
  const collect = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!ledger || busy) return
    const value = Number(amount)
    if (!Number.isFinite(value) || value <= 0 || value > ledger.closingBalance) { toast('Enter an amount up to the outstanding balance.', 'err'); return }
    setBusy(true)
    try {
      await api.collectFromCustomer({ customerId: ledger.customer.id, saleId: null, amount: value, method: 'cash', reference: null, note: 'Cash received at POS against customer account' })
      setAmount('')
      setLedger(await api.customerLedger(ledger.customer.id))
      await props.onRefresh()
      toast('Payment saved. Customer balance updated.', 'ok')
    } catch (e) { toast((e as Error).message, 'err') } finally { setBusy(false) }
  }
  return <>
    <section className="pos-customer">
      <div className="payment-title"><span>Customer account</span>{props.admin && <button className="btn small" onClick={() => { setName(props.name); setPhone(''); setAddress(''); setCreating(true) }}>+ New customer</button>}</div>
      <div className="customer-picker" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setListOpen(false) }}>
        <label className="customer-field-label" htmlFor={listId + '-input'}>Customer list</label>
        <div className="customer-search-box">
          <span aria-hidden="true" className="customer-search-icon"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="10" cy="10" r="6" /><path d="m15 15 5 5" /></svg></span>
          <input id={listId + '-input'} className="input" role="combobox" aria-autocomplete="list" aria-expanded={listOpen} aria-controls={listId} aria-activedescendant={listOpen ? listId + '-' + activeIndex : undefined}
            placeholder="Click to select an existing customer" value={listOpen ? query : customer ? customer.name : query}
            onFocus={() => { setQuery(''); setActiveIndex(0); setListOpen(true) }}
            onClick={() => setListOpen(true)}
            onChange={e => { setQuery(e.target.value); setActiveIndex(0); setListOpen(true) }}
            onKeyDown={e => {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setListOpen(true); setActiveIndex(i => Math.max(0, Math.min(matches.length, i + (e.key === 'ArrowDown' ? 1 : -1)))) }
              if (e.key === 'Enter' && listOpen) { e.preventDefault(); selectCustomer(activeIndex === 0 ? undefined : matches[activeIndex - 1]) }
              if (e.key === 'Escape') { e.stopPropagation(); setListOpen(false) }
            }} />
          <span aria-hidden="true" className="customer-search-chevron"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m5 9 7 7 7-7" /></svg></span>
        </div>
        {listOpen && <div className="customer-options" id={listId} role="listbox" aria-label="Saved customers">
          <div className="customer-options-heading">Saved customers ({matches.length})</div>
          <button type="button" role="option" aria-selected={!customer} id={listId + '-0'} className={'customer-option' + (activeIndex === 0 ? ' highlighted' : '')} onMouseDown={e => e.preventDefault()} onClick={() => selectCustomer()}><span><strong>Walk-in customer</strong><small>Cash sale without a saved account</small></span></button>
          {matches.map((c, i) => <button type="button" key={c.id} id={listId + '-' + (i + 1)} role="option" aria-selected={c.id === props.customerId} className={'customer-option' + (activeIndex === i + 1 ? ' highlighted' : '')} onMouseDown={e => e.preventDefault()} onClick={() => selectCustomer(c)}><span><strong>{c.name}</strong><small>{c.phone || 'No phone'} / {c.code}</small></span><span className="customer-option-balance"><small>Previous balance</small><strong>{fmtMoney(c.balance)}</strong></span></button>)}
          {!matches.length && <p className="customer-no-results">No saved customer found. Add a new customer below.</p>}
        </div>}
      </div>
      <form className="customer-details-form" onSubmit={e => { e.preventDefault(); if (!customer && props.admin) void save(e, props.name) }}>
        <div className="customer-fields">
          <label className="customer-field-label">Customer name<input className="input" value={customer?.name ?? props.name} readOnly={!!customer} required placeholder="Enter customer name" onChange={e => props.onSelect(0, e.target.value)} /></label>
          <label className="customer-field-label">Phone number<input className="input" type="tel" value={customer ? customer.phone || '' : phone} readOnly={!!customer} required placeholder="03XX XXXXXXX" onChange={e => setPhone(e.target.value)} /></label>
        </div>
        {!customer && props.admin && (props.name.trim() || phone.trim()) && <button className="btn small customer-save" disabled={busy || !props.name.trim() || !phone.trim()}>{busy ? 'Saving...' : 'Save customer account'}</button>}
      </form>
      {customer ? <>
        <div className="customer-identity"><span className="customer-avatar">{customer.name.slice(0, 1).toUpperCase()}</span><div><strong>{customer.name}</strong><small>{customer.code}{customer.phone ? ` · ${customer.phone}` : ''}</small></div><button className="btn small" onClick={() => void openLedger()}>View ledger</button></div>
        <div className="customer-balances"><div><small>Previous balance</small><strong>{fmtMoney(customer.balance)}</strong></div><div><small>This invoice credit</small><strong>{fmtMoney(props.credit)}</strong></div><div><small>Balance after sale</small><strong>{fmtMoney(customer.balance + props.credit)}</strong></div></div>
        <p className="customer-note">Every credit sale is saved to this account. Select this customer again for future purchases.{customer.creditLimit !== null ? ` Credit limit: ${fmtMoney(customer.creditLimit)}.` : ''}</p>
      </> : <p className="customer-note">Cash sale: name is optional. For udhaar, select or save a customer account.</p>}
    </section>
    {creating && <Modal title="Add customer account" onClose={() => !busy && setCreating(false)}><form onSubmit={e => void save(e)} className="pos-customer-form">
      <label>Customer name<input autoFocus required className="input" value={name} onChange={e => setName(e.target.value)} /></label>
      <label>Phone number<input required type="tel" className="input" value={phone} onChange={e => setPhone(e.target.value)} /></label>
      <label>Address (optional)<input className="input" value={address} onChange={e => setAddress(e.target.value)} /></label>
      <p className="customer-note">Starts with zero balance and no credit limit. Existing phone numbers select the saved account. Credit limits can be changed in Customers.</p>
      <button className="btn primary" disabled={busy || !name.trim() || !phone.trim()}>{busy ? 'Saving…' : 'Save & select customer'}</button>
    </form></Modal>}
    {ledger && <Modal title={`${ledger.customer.name} — Account ledger`} onClose={() => !busy && setLedger(null)} wide>
      <div className="customer-ledger-total">Outstanding balance <strong>{fmtMoney(ledger.closingBalance)}</strong></div>
      {props.admin && ledger.closingBalance > 0 && <form className="customer-collect" onSubmit={e => void collect(e)}><label>Receive cash against previous balance<input className="input" type="number" min="0.01" max={ledger.closingBalance} step="0.01" required value={amount} onChange={e => setAmount(e.target.value)} /></label><button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Receive payment'}</button></form>}
      <table className="grid"><thead><tr><th>Date</th><th>Reference</th><th>Credit sale</th><th>Received / return</th><th>Balance</th></tr></thead><tbody>{ledger.lines.map((l, i) => <tr key={i}><td>{l.date.slice(0, 10)}</td><td>{l.reference}<small className="ledger-detail">{l.detail}</small></td><td>{fmtMoney(l.debit)}</td><td>{fmtMoney(l.credit)}</td><td>{fmtMoney(l.balance)}</td></tr>)}</tbody></table>
      {!ledger.lines.length && <div className="empty">No account transactions yet.</div>}
    </Modal>}
  </>
}
