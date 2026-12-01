// ─── Hardware scanner "wedge" support (feature pack: barcode scanning) ─────
// Global keystroke capture: rapid digit bursts typed anywhere on the POS
// screen (not inside a form field) are treated as scanner input. The pure
// buffer logic lives in src/shared/scanner-wedge.ts (DOM-free, unit-tested).
import { useEffect, useRef } from 'react'
import { createWedgeBuffer } from '../../../shared/scanner-wedge'

export { createWedgeBuffer } from '../../../shared/scanner-wedge'
export type { WedgeBufferOptions } from '../../../shared/scanner-wedge'

export interface WedgeOptions {
  /** Called with the decoded burst, e.g. "8001234500016". */
  onScan: (code: string) => void
  /** Max interval between keystrokes to count as scanner input (ms). */
  maxGapMs?: number
  /** Min burst length to count as a scan (EAN-13 = 13, UPC = 12). */
  minLength?: number
  /** Max burst length; longer bursts are typing. */
  maxLength?: number
}

/** Global keystroke wedge; ignores keystrokes typed into form fields. */
export function useScannerWedge(opts: WedgeOptions): void {
  const { onScan } = opts
  const ref = useRef(onScan)
  ref.current = onScan
  useEffect(() => {
    const maxGapMs = opts.maxGapMs ?? 90
    const minLength = opts.minLength ?? 12
    const maxLength = opts.maxLength ?? 14
    const buf = createWedgeBuffer({ maxGapMs, minLength, maxLength, onScan: (c) => ref.current(c) })
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) {
        // Typing into a field: the scan box form handles Enter itself.
        buf.reset()
        return
      }
      buf.push(e.key, Date.now())
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}
