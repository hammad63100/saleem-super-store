// ─── App shell: login gate, sidebar navigation, idle lock ───────────────────
// Sidebar groups follow the PRD delivery phases: POS operations, catalogue,
// supply chain, back office (Phase 2/3 modules).
import React, { useCallback, useEffect, useState } from 'react'
import { api, setToken, onLocked } from './lib/api'
import { ToastHost, toast } from './components/ui'
import Login from './pages/Login'
import Dashboard from './pages/Dashboard'
import Pos from './pages/Pos'
import Products from './pages/Products'
import Inventory from './pages/Inventory'
import SalesHistory from './pages/SalesHistory'
import Settings from './pages/Settings'
import Purchases from './pages/Purchases'
import Suppliers from './pages/Suppliers'
import Customers from './pages/Customers'
import Employees from './pages/Employees'
import Expenses from './pages/Expenses'
import Reports from './pages/Reports'
import { LOGO_DATA_URI } from '../../shared/logo'
import type { StoreSettings, SessionUser } from './lib/types'

export type Page =
  | 'home'
  | 'pos'
  | 'products'
  | 'inventory'
  | 'sales'
  | 'purchases'
  | 'suppliers'
  | 'customers'
  | 'employees'
  | 'expenses'
  | 'reports'
  | 'settings'

const PAGE_META: Record<Page, { title: string; crumb: string; icon: string }> = {
  home: { title: 'Owner Dashboard', crumb: 'Overview', icon: '◧' },
  pos: { title: 'Point of Sale', crumb: 'Checkout', icon: '⌗' },
  sales: { title: 'Sales History & Returns', crumb: 'Invoices', icon: '≡' },
  products: { title: 'Products & Catalogue', crumb: 'Catalogue', icon: '❑' },
  inventory: { title: 'Stock Control', crumb: 'Inventory', icon: '⇄' },
  purchases: { title: 'Purchases & Receiving', crumb: 'Supply', icon: '⇩' },
  suppliers: { title: 'Suppliers & Payables', crumb: 'Supply', icon: '▤' },
  customers: { title: 'Customers & Credit', crumb: 'Receivables', icon: '☺' },
  employees: { title: 'Employees & Payroll', crumb: 'Back office', icon: '☰' },
  expenses: { title: 'Expenses', crumb: 'Back office', icon: '◱' },
  reports: { title: 'Reports & Exports', crumb: 'Back office', icon: '▦' },
  settings: { title: 'Settings', crumb: 'Configuration', icon: '⚙' }
}

export default function App(): React.ReactElement {
  const [authed, setAuthed] = useState(false)
  const [page, setPage] = useState<Page>('home')
  const [storeName, setStoreName] = useState('Saleem Super Store')
  const [user, setUser] = useState<SessionUser | null>(null)
  const [stockAlertCount, setStockAlertCount] = useState(0)
  const isAdmin = user?.role === 'admin'

  const refreshMeta = useCallback((): void => {
    api
      .getSettings()
      .then((s: StoreSettings) => setStoreName(s.storeName || 'Saleem Super Store'))
      .catch(() => undefined)
    api
      .alerts()
      .then((a) => setStockAlertCount(a.filter((x) => x.severity !== 'info').length))
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    if (!authed) return
    refreshMeta()
    const unlock = onLocked(() => {
      setToken(null)
      setAuthed(false)
      toast('Session locked. Please sign in again.', 'info')
    })
    return unlock
  }, [authed, refreshMeta])

  const handleLogin = (u: SessionUser): void => {
    setUser(u)
    setAuthed(true)
    // Salespersons start on the POS; the owner starts on the dashboard.
    setPage(u.role === 'admin' ? 'home' : 'pos')
    refreshMeta()
  }

  const handleLogout = (): void => {
    api.logout().catch(() => undefined)
    setToken(null)
    setAuthed(false)
  }

  if (!authed) {
    return (
      <>
        <Login onLogin={handleLogin} />
        <ToastHost />
      </>
    )
  }

  const nav = (p: Page): void => setPage(p)

  // Dev-only hook used by the screenshot harness (no effect in production build)
  ;(window as unknown as Record<string, unknown>).__sssNav = nav

  const meta = PAGE_META[page]
  const navBtn = (p: Page, label: string, icon: string): React.ReactElement => (
    <button className={page === p ? 'nav-item active' : 'nav-item'} onClick={() => { nav(p); if (p === 'inventory') refreshMeta() }}>
      <span className="icon">{icon}</span> {label}
      {p === 'inventory' && stockAlertCount > 0 ? <span className="nav-badge">{stockAlertCount}</span> : null}
    </button>
  )

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-logo">
            <img src={LOGO_DATA_URI} alt="Saleem Super Stores" />
          </div>
          <div>
            <div className="brand-name">{storeName}</div>
            <div className="brand-sub">Retail &amp; POS · full system</div>
          </div>
        </div>
        <nav className="nav">
          {isAdmin ? navBtn('home', 'Dashboard', '◧') : null}
          <div className="nav-group">Checkout</div>
          {navBtn('pos', 'Point of Sale', '⌗')}
          {navBtn('sales', 'Sales History', '≡')}
          {isAdmin ? (
            <>
              <div className="nav-group">Catalogue</div>
              {navBtn('products', 'Products', '❑')}
              {navBtn('inventory', 'Stock Control', '⇄')}
              <div className="nav-group">Supply &amp; Credit</div>
              {navBtn('purchases', 'Purchases', '⇩')}
              {navBtn('suppliers', 'Suppliers', '▤')}
              {navBtn('customers', 'Customers', '☺')}
              <div className="nav-group">Back Office</div>
              {navBtn('employees', 'Employees', '☰')}
              {navBtn('expenses', 'Expenses', '◱')}
              {navBtn('reports', 'Reports', '▦')}
            </>
          ) : (
            <div className="nav-note">
              Salesperson view — billing, held carts and your own invoices. Stock, pricing and
              back-office pages are reserved for the Admin account.
            </div>
          )}
        </nav>
        <div className="sidebar-foot">
          <div>
            {user?.displayName ?? user?.username ?? ''}
            <span className={isAdmin ? 'chip ok' : 'chip'} style={{ marginLeft: 6 }}>
              {isAdmin ? 'Admin' : 'Salesperson'}
            </span>
          </div>
          <div style={{ marginTop: 3 }}>Offline · local database</div>
          <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
            {isAdmin ? (
              <button className="lock-btn" style={{ flex: 1 }} onClick={() => nav('settings')}>
                ⚙ Settings
              </button>
            ) : null}
            <button className="lock-btn" style={{ flex: 1 }} onClick={handleLogout}>
              🔒 Lock session
            </button>
          </div>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <div>
            <div className="title">{meta.title}</div>
            <div className="crumb">{meta.crumb}</div>
          </div>
          <div className="spacer" />
          <div className="date">
            {new Date().toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })}
          </div>
        </header>
        <main className="content">
          {page === 'home' && isAdmin && <Dashboard onNavigate={nav} />}
          {page === 'pos' && <Pos role={user?.role ?? 'admin'} />}
          {page === 'products' && isAdmin && <Products onChanged={refreshMeta} />}
          {page === 'inventory' && isAdmin && <Inventory onChanged={refreshMeta} />}
          {page === 'sales' && <SalesHistory role={user?.role ?? 'admin'} username={user?.username ?? ''} />}
          {page === 'purchases' && isAdmin && <Purchases />}
          {page === 'suppliers' && isAdmin && <Suppliers />}
          {page === 'customers' && isAdmin && <Customers />}
          {page === 'employees' && isAdmin && <Employees />}
          {page === 'expenses' && isAdmin && <Expenses />}
          {page === 'reports' && isAdmin && <Reports />}
          {page === 'settings' && isAdmin && <Settings onChanged={refreshMeta} />}
        </main>
      </div>
      <ToastHost />
    </div>
  )
}
