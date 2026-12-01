// ─── Scanner feedback beeps (feature pack: barcode scanning) ────────────────
// Short WebAudio tones: success (high) / error (low). Safe no-op when audio
// is unavailable (e.g. headless test environments).
let ctx: AudioContext | null = null

function audioCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null
  try {
    if (!ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctor) return null
      ctx = new Ctor()
    }
    if (ctx.state === 'suspended') void ctx.resume()
    return ctx
  } catch {
    return null
  }
}

function tone(freq: number, ms: number, delay = 0): void {
  const c = audioCtx()
  if (!c) return
  const osc = c.createOscillator()
  const gain = c.createGain()
  osc.type = 'square'
  osc.frequency.value = freq
  gain.gain.setValueAtTime(0.08, c.currentTime + delay)
  gain.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + delay + ms / 1000)
  osc.connect(gain).connect(c.destination)
  osc.start(c.currentTime + delay)
  osc.stop(c.currentTime + delay + ms / 1000)
}

export function beepOk(): void {
  tone(1180, 70)
}

export function beepErr(): void {
  tone(240, 160)
}
