// ─── Shared UI primitives: modal, toasts, confirm dialogs ───────────────────
import React, { useEffect, useState } from 'react'

// ── Modal ──
export function Modal(props: {
  title: string
  onClose: () => void
  children: React.ReactNode
  footer?: React.ReactNode
  wide?: boolean
}): React.ReactElement {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') props.onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [props])
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className={props.wide ? 'modal wide' : 'modal'}>
        <div className="modal-head">
          {props.title}
          <button className="x" onClick={props.onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="modal-body">{props.children}</div>
        {props.footer ? <div className="modal-foot">{props.footer}</div> : null}
      </div>
    </div>
  )
}

// ── Toasts ──
export interface ToastMsg {
  id: number
  text: string
  kind: 'ok' | 'err' | 'info'
}

let toastSeq = 1
const toastListeners: ((msgs: ToastMsg[]) => void)[] = []
let toastState: ToastMsg[] = []

export function toast(text: string, kind: ToastMsg['kind'] = 'info'): void {
  const msg = { id: toastSeq++, text, kind }
  toastState = [...toastState, msg]
  toastListeners.forEach((l) => l(toastState))
  setTimeout(() => {
    toastState = toastState.filter((t) => t.id !== msg.id)
    toastListeners.forEach((l) => l(toastState))
  }, kind === 'err' ? 6000 : 3500)
}

export function ToastHost(): React.ReactElement {
  const [msgs, setMsgs] = useState<ToastMsg[]>([])
  useEffect(() => {
    toastListeners.push(setMsgs)
    return () => {
      const i = toastListeners.indexOf(setMsgs)
      if (i >= 0) toastListeners.splice(i, 1)
    }
  }, [])
  return (
    <div className="toast-host">
      {msgs.map((m) => (
        <div key={m.id} className={`toast ${m.kind}`}>
          {m.kind === 'ok' ? '✓' : m.kind === 'err' ? '⚠' : 'ℹ'} {m.text}
        </div>
      ))}
    </div>
  )
}

// ── Confirm dialog (sensitive actions per PRD §5.2) ──
export function Confirm(props: {
  title: string
  message: string
  detail?: string
  confirmLabel?: string
  danger?: boolean
  onConfirm: () => void
  onCancel: () => void
  open: boolean
}): React.ReactElement | null {
  if (!props.open) return null
  return (
    <Modal
      title={props.title}
      onClose={props.onCancel}
      footer={
        <>
          <button className="btn" onClick={props.onCancel}>
            Cancel
          </button>
          <button className={props.danger ? 'btn danger' : 'btn primary'} onClick={props.onConfirm}>
            {props.confirmLabel ?? 'Confirm'}
          </button>
        </>
      }
    >
      <p style={{ margin: '0 0 6px', fontSize: 14 }}>{props.message}</p>
      {props.detail ? <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-soft)', whiteSpace: 'pre-line' }}>{props.detail}</p> : null}
    </Modal>
  )
}

export function EmptyState(props: { text: string }): React.ReactElement {
  return <div className="empty">{props.text}</div>
}

export function Chip(props: { kind: 'ok' | 'warn' | 'danger' | 'info' | 'neutral'; children: React.ReactNode }): React.ReactElement {
  return <span className={`chip ${props.kind}`}>{props.children}</span>
}
