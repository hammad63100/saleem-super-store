// ─── Login / first-run admin setup (PRD SYS-03) ─────────────────────────────
import React, { useEffect, useState } from 'react'
import { api, setToken } from '../lib/api'
import { toast } from '../components/ui'
import { LOGO_DATA_URI } from '../../../shared/logo'
import type { SessionUser } from '../lib/types'

export default function Login(props: { onLogin: (user: SessionUser) => void }): React.ReactElement {
  const [needsSetup, setNeedsSetup] = useState(false)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api
      .authStatus()
      .then((s) => setNeedsSetup(s.needsSetup))
      .catch((e: Error) => toast(e.message, 'err'))
  }, [])

  const submit = (e: React.FormEvent): void => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    const done = (): void => setBusy(false)
    if (needsSetup) {
      if (password !== confirm) {
        toast('Passwords do not match.', 'err')
        done()
        return
      }
      api
        .createAdmin(username, password)
        .then(() => api.login(username, password))
        .then((r) => {
          setToken(r.token)
          props.onLogin({ id: 0, username: r.username, displayName: r.displayName, role: r.role })
          toast('Admin account created. Welcome!', 'ok')
        })
        .catch((err: Error) => toast(err.message, 'err'))
        .finally(done)
    } else {
      api
        .login(username, password)
        .then((r) => {
          setToken(r.token)
          props.onLogin({ id: 0, username: r.username, displayName: r.displayName, role: r.role })
        })
        .catch((err: Error) => toast(err.message, 'err'))
        .finally(done)
    }
  }

  return (
    <div className="login-wrap">
      <div>
        <form className="login-card" onSubmit={submit}>
          <div className="login-brand">
            <div className="brand-logo">
              <img src={LOGO_DATA_URI} alt="Saleem Super Stores" />
            </div>
            <div>
              <h1>Saleem Super Store</h1>
              <p>Retail Management &amp; Point of Sale</p>
            </div>
          </div>
          <div className="field">
            <label>Username</label>
            <input
              className="input"
              autoFocus
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder={needsSetup ? 'e.g. saleem' : 'Username'}
            />
          </div>
          <div className="field">
            <label>Password</label>
            <input
              className="input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password"
            />
          </div>
          {needsSetup ? (
            <>
              <div className="field">
                <label>Confirm password</label>
                <input
                  className="input"
                  type="password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder="Repeat password"
                />
              </div>
              <div className="login-note">
                First run: create the Admin account for this store. The Admin owns the whole system
                (catalogue, inventory, purchasing, finance, settings) and can add salesperson accounts
                later under Settings → Users &amp; roles.
              </div>
            </>
          ) : null}
          <button className="btn primary wide" style={{ marginTop: 14, padding: '11px' }} disabled={busy}>
            {needsSetup ? 'Create Admin & Sign In' : 'Sign In'}
          </button>
        </form>
        <p style={{ textAlign: 'center', color: '#7f8ca3', fontSize: 12, marginTop: 14 }}>
          Offline desktop application — data stays on this computer.
        </p>
      </div>
    </div>
  )
}
