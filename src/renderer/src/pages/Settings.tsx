// ─── Settings: store, receipts/hardware, users, security, backup, audit ──────
import React, { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { fmtDateTime, fmtMoney } from '../lib/format'
import { Modal, Confirm, toast, Chip } from '../components/ui'
import type { AppUser, StoreSettings, TaxCategory, BackupRecord, UserInput, UserRole } from '../lib/types'

type Tab = 'store' | 'receipt' | 'users' | 'security' | 'backup' | 'audit'

export default function Settings(props: { onChanged: () => void }): React.ReactElement {
  const [tab, setTab] = useState<Tab>('store')
  return (
    <div className="card">
      <div className="tabs">
        {(['store', 'receipt', 'users', 'security', 'backup', 'audit'] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? 'tab active' : 'tab'} onClick={() => setTab(t)}>
            {t === 'store'
              ? 'Store & tax'
              : t === 'receipt'
                ? 'Receipts & hardware'
                : t === 'users'
                  ? 'Users & roles'
                  : t === 'security'
                    ? 'Security'
                    : t === 'backup'
                      ? 'Backup & restore'
                      : 'Audit trail'}
          </button>
        ))}
      </div>
      {tab === 'store' && <StoreTab onChanged={props.onChanged} />}
      {tab === 'receipt' && <ReceiptTab />}
      {tab === 'users' && <UsersTab />}
      {tab === 'security' && <SecurityTab />}
      {tab === 'backup' && <BackupTab />}
      {tab === 'audit' && <AuditTab />}
    </div>
  )
}

// ── Users & roles (feature pack: salesperson login) ──
function UsersTab(): React.ReactElement {
  const [users, setUsers] = useState<AppUser[]>([])
  const [formOpen, setFormOpen] = useState(false)
  const [resetFor, setResetFor] = useState<AppUser | null>(null)
  const [newPassword, setNewPassword] = useState('')
  const [form, setForm] = useState<UserInput>({
    username: '',
    displayName: '',
    role: 'salesperson',
    password: ''
  })

  const refresh = useCallback((): void => {
    api.usersList().then(setUsers).catch((e: Error) => toast(e.message, 'err'))
  }, [])
  useEffect(refresh, [refresh])

  const roleChip = (r: UserRole): React.ReactElement =>
    r === 'admin' ? <Chip kind="ok">admin</Chip> : <Chip kind="warn">salesperson</Chip>

  return (
    <>
      <div className="card-title">
        Application users
        <span className="spacer" />
        <button className="btn small primary" onClick={() => setFormOpen(true)}>
          + Add user
        </button>
      </div>
      <table className="grid">
        <thead>
          <tr>
            <th>User</th>
            <th>Role</th>
            <th>Status</th>
            <th>Last login</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id}>
              <td>
                <b>{u.displayName}</b>
                <div style={{ fontSize: 11, color: 'var(--ink-faint)' }}>@{u.username}</div>
              </td>
              <td>{roleChip(u.role)}</td>
              <td>{u.isActive ? <Chip kind="ok">active</Chip> : <Chip kind="neutral">deactivated</Chip>}</td>
              <td style={{ fontSize: 12 }}>{u.lastLoginAt ? fmtDateTime(u.lastLoginAt) : 'never'}</td>
              <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                <button
                  className="btn small ghost"
                  onClick={() => {
                    setResetFor(u)
                    setNewPassword('')
                  }}
                >
                  Reset password
                </button>{' '}
                <button
                  className="btn small ghost"
                  onClick={() =>
                    api
                      .setUserActive(u.id, !u.isActive)
                      .then(() => {
                        toast(u.isActive ? `@${u.username} deactivated.` : `@${u.username} reactivated.`, 'ok')
                        refresh()
                      })
                      .catch((e: Error) => toast(e.message, 'err'))
                  }
                >
                  {u.isActive ? 'Deactivate' : 'Reactivate'}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="hint" style={{ marginTop: 12, maxWidth: 640 }}>
        <b>Admin</b> owns everything (catalogue, stock, purchasing, finance, settings, users).{' '}
        <b>Salesperson</b> accounts can bill at the POS, hold carts and see their own invoices only —
        pricing, stock and back-office pages stay admin-only, enforced in the main process.
      </div>

      {formOpen ? (
        <Modal
          title="Add user"
          onClose={() => setFormOpen(false)}
          footer={
            <>
              <button className="btn" onClick={() => setFormOpen(false)}>
                Cancel
              </button>
              <button
                className="btn primary"
                disabled={form.username.trim().length < 3 || form.password.length < 6 || !form.displayName.trim()}
                onClick={() =>
                  api
                    .createUser(form)
                    .then(() => {
                      toast(`User @${form.username} created.`, 'ok')
                      setFormOpen(false)
                      setForm({ username: '', displayName: '', role: 'salesperson', password: '' })
                      refresh()
                    })
                    .catch((e: Error) => toast(e.message, 'err'))
                }
              >
                Create user
              </button>
            </>
          }
        >
          <div className="field">
            <label>Username (used to sign in, min 3 characters)</label>
            <input className="input" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="e.g. sana" />
          </div>
          <div className="field">
            <label>Display name (shown on invoices)</label>
            <input className="input" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} placeholder="e.g. Sana Khalid" />
          </div>
          <div className="field">
            <label>Role</label>
            <select className="select" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as UserRole })}>
              <option value="salesperson">Salesperson — POS billing only</option>
              <option value="admin">Admin — full system</option>
            </select>
          </div>
          <div className="field">
            <label>Password (min 6 characters)</label>
            <input className="input" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          </div>
        </Modal>
      ) : null}

      {resetFor ? (
        <Modal
          title={`Reset password — @${resetFor.username}`}
          onClose={() => setResetFor(null)}
          footer={
            <>
              <button className="btn" onClick={() => setResetFor(null)}>
                Cancel
              </button>
              <button
                className="btn primary"
                disabled={newPassword.length < 6}
                onClick={() =>
                  api
                    .resetUserPassword(resetFor.id, newPassword)
                    .then(() => {
                      toast(`Password for @${resetFor.username} reset.`, 'ok')
                      setResetFor(null)
                    })
                    .catch((e: Error) => toast(e.message, 'err'))
                }
              >
                Reset password
              </button>
            </>
          }
        >
          <div className="field">
            <label>New password (min 6 characters)</label>
            <input className="input" type="password" autoFocus value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
          </div>
          <div className="hint">The user signs in with their username and this new password on the next login.</div>
        </Modal>
      ) : null}
    </>
  )
}

function StoreTab(props: { onChanged: () => void }): React.ReactElement {
  const [s, setS] = useState<StoreSettings | null>(null)
  const [taxes, setTaxes] = useState<TaxCategory[]>([])
  const [taxForm, setTaxForm] = useState<{ id: number | null; name: string; ratePercent: number; isDefault: boolean } | null>(null)

  useEffect(() => {
    api.getSettings().then(setS).catch((e: Error) => toast(e.message, 'err'))
    api.taxCategories().then(setTaxes).catch(() => undefined)
  }, [])

  if (!s) return <div className="empty">Loading settings…</div>
  const set = <K extends keyof StoreSettings>(k: K, v: StoreSettings[K]): void => setS({ ...s, [k]: v })

  return (
    <>
      <div className="row">
        <div>
          <div className="field">
            <label>Store name (prints on receipts)</label>
            <input className="input" value={s.storeName} onChange={(e) => set('storeName', e.target.value)} />
          </div>
          <div className="field">
            <label>Address</label>
            <input className="input" value={s.storeAddress} onChange={(e) => set('storeAddress', e.target.value)} />
          </div>
          <div className="row">
            <div className="field">
              <label>Phone</label>
              <input className="input" value={s.storePhone} onChange={(e) => set('storePhone', e.target.value)} />
            </div>
            <div className="field">
              <label>Currency</label>
              <input className="input" value={s.currency} onChange={(e) => set('currency', e.target.value)} />
            </div>
          </div>
          <div className="field">
            <label>Receipt footer message</label>
            <input className="input" value={s.receiptFooter} onChange={(e) => set('receiptFooter', e.target.value)} />
          </div>
        </div>
        <div>
          <div className="field">
            <label>Invoice number prefix</label>
            <input className="input mono" value={s.invoicePrefix} onChange={(e) => set('invoicePrefix', e.target.value)} />
            <div className="hint">Invoices run {s.invoicePrefix}-000001, {s.invoicePrefix}-000002 …</div>
          </div>
          <div className="field">
            <label>Expiry warning window (days)</label>
            <input className="input" type="number" min="0" value={s.expiryWarningDays} onChange={(e) => set('expiryWarningDays', Number(e.target.value))} />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input type="checkbox" checked={s.lowStockAlertsEnabled} onChange={(e) => set('lowStockAlertsEnabled', e.target.checked)} />
              Show low-stock alerts badge
            </label>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input type="checkbox" checked={s.allowBelowCostSale} onChange={(e) => set('allowBelowCostSale', e.target.checked)} />
              Allow sales below cost (still asks for confirmation)
            </label>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input type="checkbox" checked={s.blockNegativeStock} onChange={(e) => set('blockNegativeStock', e.target.checked)} />
              Block negative stock at checkout
            </label>
          </div>
        </div>
      </div>
      <div className="row" style={{ marginTop: 4 }}>
        <div>
          <div className="field">
            <label>Credit sale due period (days)</label>
            <input className="input" type="number" min="0" value={s.creditDueDays} onChange={(e) => set('creditDueDays', Number(e.target.value))} />
            <div className="hint">Customer credit invoices fall due this many days after the sale.</div>
          </div>
        </div>
        <div>
          <div className="field">
            <label>Cash count tolerance (PKR)</label>
            <input className="input" type="number" min="0" step="0.01" value={s.cashDiffTolerance} onChange={(e) => set('cashDiffTolerance', Number(e.target.value))} />
            <div className="hint">Closing a shift with a difference above this requires an explanation for the audit trail.</div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input type="checkbox" checked={s.blindCashCount} onChange={(e) => set('blindCashCount', e.target.checked)} />
              Blind cash count on shift close (count before seeing the expected figure)
            </label>
          </div>
        </div>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
        <button
          className="btn primary"
          onClick={() =>
            api
              .saveSettings(s)
              .then(() => {
                toast('Settings saved.', 'ok')
                props.onChanged()
              })
              .catch((e: Error) => toast(e.message, 'err'))
          }
        >
          Save store settings
        </button>
      </div>

      <div style={{ marginTop: 18 }}>
        <div className="card-title">
          Tax categories
          <span className="spacer" />
          <button className="btn small primary" onClick={() => setTaxForm({ id: null, name: '', ratePercent: 0, isDefault: false })}>
            + New tax category
          </button>
        </div>
        <table className="grid">
          <thead>
            <tr>
              <th>Name</th>
              <th className="num">Rate %</th>
              <th>Default</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {taxes.map((t) => (
              <tr key={t.id}>
                <td>{t.name}</td>
                <td className="num">{t.ratePercent}</td>
                <td>{t.isDefault ? <Chip kind="info">default</Chip> : ''}</td>
                <td style={{ textAlign: 'right' }}>
                  <button className="btn small ghost" onClick={() => setTaxForm({ id: t.id, name: t.name, ratePercent: t.ratePercent, isDefault: Boolean(t.isDefault) })}>
                    Edit
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {taxForm ? (
        <Modal
          title={taxForm.id ? 'Edit tax category' : 'New tax category'}
          onClose={() => setTaxForm(null)}
          footer={
            <>
              <button className="btn" onClick={() => setTaxForm(null)}>
                Cancel
              </button>
              <button
                className="btn primary"
                onClick={() =>
                  api
                    .saveTaxCategory(taxForm.id, taxForm.name, taxForm.ratePercent, taxForm.isDefault)
                    .then((list) => {
                      setTaxes(list)
                      setTaxForm(null)
                      toast('Tax category saved.', 'ok')
                    })
                    .catch((e: Error) => toast(e.message, 'err'))
                }
              >
                Save
              </button>
            </>
          }
        >
          <div className="row">
            <div className="field">
              <label>Name</label>
              <input className="input" value={taxForm.name} onChange={(e) => setTaxForm({ ...taxForm, name: e.target.value })} placeholder="e.g. Standard 17%" />
            </div>
            <div className="field">
              <label>Rate (%)</label>
              <input className="input" type="number" min="0" max="100" step="0.01" value={taxForm.ratePercent} onChange={(e) => setTaxForm({ ...taxForm, ratePercent: Number(e.target.value) })} />
            </div>
          </div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
            <input type="checkbox" checked={taxForm.isDefault} onChange={(e) => setTaxForm({ ...taxForm, isDefault: e.target.checked })} />
            Use as default for new products
          </label>
        </Modal>
      ) : null}
    </>
  )
}

function ReceiptTab(): React.ReactElement {
  const [s, setS] = useState<StoreSettings | null>(null)
  const [printers, setPrinters] = useState<string[]>([])
  const [testPrinting, setTestPrinting] = useState(false)

  useEffect(() => {
    api.getSettings().then(setS).catch((e: Error) => toast(e.message, 'err'))
    api.printers().then(setPrinters).catch(() => setPrinters([]))
  }, [])

  if (!s) return <div className="empty">Loading…</div>
  const set = <K extends keyof StoreSettings>(k: K, v: StoreSettings[K]): void => setS({ ...s, [k]: v })

  return (
    <>
      <div className="row">
        <div>
          <div className="field">
            <label>Receipt paper size</label>
            <select className="select" value={s.receiptPaper} onChange={(e) => set('receiptPaper', e.target.value as StoreSettings['receiptPaper'])}>
              <option value="thermal58">Thermal 58 mm</option>
              <option value="thermal80">Thermal 80 mm</option>
              <option value="a4">A4 (PDF style)</option>
            </select>
            <div className="hint">Thermal layouts print narrow receipts; A4 produces a full-page invoice.</div>
          </div>
          <div className="field">
            <label>Silent printer (optional)</label>
            <select className="select" value={s.printerName} onChange={(e) => set('printerName', e.target.value)}>
              <option value="">Show print dialog each time</option>
              {printers.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <div className="hint">Select your thermal printer for one-click silent printing.</div>
          </div>
          <button
            className="btn primary"
            onClick={() =>
              api
                .saveSettings(s)
                .then(() => toast('Receipt settings saved.', 'ok'))
                .catch((e: Error) => toast(e.message, 'err'))
            }
          >
            Save receipt settings
          </button>
        </div>
        <div>
          <div className="field">
            <label>Device troubleshooting</label>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, color: 'var(--ink-soft)', lineHeight: 1.7 }}>
              <li>
                <b>Barcode scanner:</b> USB keyboard-wedge scanners work out of the box — click the
                scan box on the POS screen and scan. No driver needed.
              </li>
              <li>
                <b>Thermal printer:</b> install the Windows driver first, then pick the printer above.
                “Save PDF” always works as a fallback.
              </li>
              <li>
                <b>Cash drawer / label printer:</b> future phases (see PRD §8.3).
              </li>
            </ul>
          </div>
          <button
            className="btn"
            disabled={testPrinting}
            onClick={() => {
              setTestPrinting(true)
              api
                .saveSettings(s)
                .then(() => api.salesList({ limit: 1 }))
                .then((r) => {
                  if (!r.sales.length) {
                    toast('No invoice yet — make a sale first, then test the printer.', 'info')
                    return
                  }
                  return api
                    .printReceipt(r.sales[0].id, true)
                    .then(() => toast('Test receipt sent to printer.', 'ok'))
                })
                .catch((e: Error) => toast(`${e.message} — use “Save PDF” as a fallback.`, 'err'))
                .finally(() => setTestPrinting(false))
            }}
          >
            {testPrinting ? 'Testing…' : '🖨 Test print (latest invoice)'}
          </button>
        </div>
      </div>
    </>
  )
}

function SecurityTab(): React.ReactElement {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirmPwd, setConfirmPwd] = useState('')
  const [s, setS] = useState<StoreSettings | null>(null)

  useEffect(() => {
    api.getSettings().then(setS).catch(() => undefined)
  }, [])

  return (
    <div style={{ maxWidth: 460 }}>
      <div className="field">
        <label>Idle auto-lock (minutes, 0 = never)</label>
        <input
          className="input"
          type="number"
          min="0"
          value={s?.idleLockMinutes ?? 15}
          onChange={(e) => {
            if (!s) return
            setS({ ...s, idleLockMinutes: Number(e.target.value) })
          }}
        />
        <div className="hint">When idle too long the app locks itself and asks for the password again.</div>
      </div>
      <button
        className="btn"
        onClick={() => {
          if (!s) return
          api
            .saveSettings(s)
            .then(() => toast('Lock timeout saved.', 'ok'))
            .catch((e: Error) => toast(e.message, 'err'))
        }}
      >
        Save lock timeout
      </button>
      <hr style={{ border: 0, borderTop: '1px solid var(--line)', margin: '18px 0' }} />
      <div className="card-title">Change admin password</div>
      <div className="field">
        <label>Current password</label>
        <input className="input" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} />
      </div>
      <div className="field">
        <label>New password (min 6 characters)</label>
        <input className="input" type="password" value={next} onChange={(e) => setNext(e.target.value)} />
      </div>
      <div className="field">
        <label>Confirm new password</label>
        <input className="input" type="password" value={confirmPwd} onChange={(e) => setConfirmPwd(e.target.value)} />
      </div>
      <button
        className="btn primary"
        disabled={!current || next.length < 6 || next !== confirmPwd}
        onClick={() => {
          if (next !== confirmPwd) {
            toast('New passwords do not match.', 'err')
            return
          }
          api
            .changePassword(current, next)
            .then(() => {
              toast('Password changed.', 'ok')
              setCurrent('')
              setNext('')
              setConfirmPwd('')
            })
            .catch((e: Error) => toast(e.message, 'err'))
        }}
      >
        Change password
      </button>
      <div className="hint" style={{ marginTop: 14 }}>
        Passwords are stored as salted scrypt hashes; sessions are held in the secure main process
        only. Admins manage user accounts under the “Users & roles” tab.
      </div>
    </div>
  )
}

function BackupTab(): React.ReactElement {
  const [backups, setBackups] = useState<BackupRecord[]>([])
  const [s, setS] = useState<StoreSettings | null>(null)
  const [restoreAsk, setRestoreAsk] = useState<BackupRecord | null>(null)

  const refresh = useCallback((): void => {
    api.listBackups().then(setBackups).catch(() => undefined)
    api.getSettings().then(setS).catch(() => undefined)
  }, [])
  useEffect(refresh, [refresh])

  if (!s) return <div className="empty">Loading…</div>

  return (
    <>
      <div className="row">
        <div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
            <input
              type="checkbox"
              checked={s.autoBackupEnabled}
              onChange={(e) => setS({ ...s, autoBackupEnabled: e.target.checked })}
            />
            Automatic backups every
          </label>
          <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
            <input
              className="input"
              type="number"
              min="1"
              value={s.autoBackupIntervalHours}
              onChange={(e) => setS({ ...s, autoBackupIntervalHours: Number(e.target.value) })}
              style={{ width: 100 }}
            />
            <span style={{ lineHeight: '36px', fontSize: 13 }}>hours</span>
          </div>
          <div className="field" style={{ marginTop: 10 }}>
            <label>Keep newest backups (retention)</label>
            <input
              className="input"
              type="number"
              min="1"
              value={s.backupRetention}
              onChange={(e) => setS({ ...s, backupRetention: Number(e.target.value) })}
              style={{ width: 100 }}
            />
          </div>
          <button
            className="btn"
            onClick={() =>
              api
                .saveSettings(s)
                .then(() => toast('Backup schedule saved.', 'ok'))
                .catch((e: Error) => toast(e.message, 'err'))
            }
          >
            Save backup settings
          </button>
        </div>
        <div style={{ textAlign: 'right' }}>
          <button
            className="btn primary"
            style={{ padding: '14px 22px' }}
            onClick={() =>
              api
                .backupNow()
                .then((b) => {
                  toast(`Backup created: ${b.filename}`, 'ok')
                  refresh()
                })
                .catch((e: Error) => toast(e.message, 'err'))
            }
          >
            💾 Back up now
          </button>
          <div className="hint" style={{ marginTop: 8, maxWidth: 300 }}>
            Backups are stored in the app data folder. Copy them to a USB drive or another disk
            regularly — the database is the only file that matters.
          </div>
        </div>
      </div>

      <div style={{ marginTop: 16 }}>
        <div className="card-title">Backup history</div>
        <table className="grid">
          <thead>
            <tr>
              <th>When</th>
              <th>Type</th>
              <th>File</th>
              <th className="num">Size</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {backups.length === 0 ? (
              <tr>
                <td colSpan={6}>
                  <div className="empty">No backups yet — create the first one now.</div>
                </td>
              </tr>
            ) : (
              backups.map((b) => (
                <tr key={b.id}>
                  <td>{fmtDateTime(b.ts)}</td>
                  <td>{b.type}</td>
                  <td className="mono" style={{ fontSize: 11 }}>
                    {b.filename}
                  </td>
                  <td className="num">{(b.sizeBytes / 1024).toFixed(0)} KB</td>
                  <td>
                    <Chip kind="ok">{b.status}</Chip>
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <button
                      className="btn small ghost"
                      onClick={() =>
                        api
                          .verifyBackup(b.path)
                          .then((r) => (r.ok ? toast('Backup verified — database intact.', 'ok') : toast(`Verify failed: ${r.error}`, 'err')))
                          .catch((e: Error) => toast(e.message, 'err'))
                      }
                    >
                      Verify
                    </button>{' '}
                    <button className="btn small danger" onClick={() => setRestoreAsk(b)}>
                      Restore
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {restoreAsk ? (
        <Confirm
          open
          danger
          title="Restore backup"
          message={`Restore ${restoreAsk.filename}?`}
          detail="The current database will be replaced and the application will restart. Changes made after this backup are lost."
          confirmLabel="Restore & restart"
          onCancel={() => setRestoreAsk(null)}
          onConfirm={() => {
            api
              .restoreBackup(restoreAsk.path)
              .catch((e: Error) => toast(e.message, 'err'))
              .finally(() => setRestoreAsk(null))
          }}
        />
      ) : null}
    </>
  )
}

function AuditTab(): React.ReactElement {
  const [q, setQ] = useState('')
  const [entries, setEntries] = useState<{ entries: Record<string, string | number | null>[]; total: number }>({ entries: [], total: 0 })

  const refresh = useCallback((): void => {
    api
      .audit(q, 300)
      .then((r) => setEntries(r as never))
      .catch(() => undefined)
  }, [q])
  useEffect(refresh, [refresh])

  return (
    <>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <input className="input" style={{ flex: 1 }} placeholder="Search action, entity, reason…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <table className="grid">
        <thead>
          <tr>
            <th>Time</th>
            <th>Action</th>
            <th>Entity</th>
            <th>Detail</th>
          </tr>
        </thead>
        <tbody>
          {entries.entries.length === 0 ? (
            <tr>
              <td colSpan={4}>
                <div className="empty">No audit entries.</div>
              </td>
            </tr>
          ) : (
            (entries.entries as never as { id: number; ts: string; action: string; entity: string; entityId: string | null; oldValue: string | null; newValue: string | null; reason: string | null; actor: string }[]).map((a) => (
              <tr key={a.id}>
                <td style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(a.ts)}</td>
                <td className="mono" style={{ fontSize: 12 }}>
                  {a.action}
                </td>
                <td>
                  {a.entity}
                  {a.entityId ? ` #${a.entityId}` : ''}
                </td>
                <td style={{ fontSize: 12, maxWidth: 340, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {a.reason ? <b>{a.reason}</b> : ''}
                  {a.newValue ? ` ${String(a.newValue).slice(0, 120)}` : ''}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
      <div className="hint" style={{ marginTop: 10 }}>
        Audit entries cannot be edited or deleted from the application (PRD SYS-04). {entries.total} entries.
      </div>
    </>
  )
}
