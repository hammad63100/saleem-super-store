// ─── Pure hardware-scanner wedge buffer (no DOM) ────────────────────────────
// USB/Bluetooth barcode scanners behave like a keyboard: they type the code
// very fast (inter-key gap far below human typing speed) and end with Enter.
// Kept DOM-free so both the React hook and Node tests share one implementation.

export interface WedgeBufferOptions {
  /** Max interval between keystrokes to count as scanner input (ms). */
  maxGapMs: number
  /** Min burst length to count as a scan (EAN-13 = 13, UPC = 12). */
  minLength: number
  /** Max burst length; longer bursts are typing. */
  maxLength: number
  onScan: (code: string) => void
}

/**
 * Pure burst evaluator. Feed it (char, timestamp) pairs; a complete burst
 * (Enter-terminated, or cut by a pause) fires onScan exactly once.
 */
export function createWedgeBuffer(opts: WedgeBufferOptions): {
  push: (char: string, ts: number) => void
  reset: () => void
} {
  let buf = ''
  let lastTs = 0
  const evaluate = (): void => {
    if (buf.length >= opts.minLength && buf.length <= opts.maxLength) {
      opts.onScan(buf)
    }
    buf = ''
    lastTs = 0
  }
  return {
    reset(): void {
      buf = ''
      lastTs = 0
    },
    push(char: string, ts: number): void {
      // Only digits belong to a barcode burst; anything else is typing.
      if (!/^[0-9]$/.test(char)) {
        if (char === 'Enter') {
          evaluate()
          return
        }
        this.reset()
        return
      }
      if (buf.length === 0 || ts - lastTs > opts.maxGapMs) {
        // A pause means a new burst — evaluate the old one first.
        evaluate()
        buf = char
      } else {
        buf += char
      }
      lastTs = ts
      if (buf.length > opts.maxLength) this.reset()
    }
  }
}
