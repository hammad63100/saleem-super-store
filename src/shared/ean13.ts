// ─── Pure EAN-13 encoder — shared by main (label sheets) & renderer (preview)
// Produces the module pattern, check digit, validation and an SVG rendering of
// a full 13-digit EAN-13 code. No DOM or Node dependencies.

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011']
const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111']
// R is the complement of L
const R = L.map((p) => p.split('').map((b) => (b === '1' ? '0' : '1')).join(''))

// Parity structure for digit positions 2–7, keyed by the first digit.
const STRUCTURE: Record<string, string> = {
  '0': 'LLLLLL',
  '1': 'LLGLGG',
  '2': 'LLGGLG',
  '3': 'LLGGGL',
  '4': 'LGLLGG',
  '5': 'LGGLLG',
  '6': 'LGGGLL',
  '7': 'LGLGLG',
  '8': 'LGLGGL',
  '9': 'LGGLGL'
}

/** EAN-13 check digit from the first 12 digits. */
export function ean13CheckDigit(first12: string): number {
  let sum = 0
  for (let i = 0; i < 12; i++) {
    const d = Number(first12[i])
    if (!Number.isInteger(d) || Number.isNaN(d)) throw new Error(`Invalid digit "${first12[i]}" in ${first12}`)
    sum += i % 2 === 0 ? d : d * 3
  }
  return (10 - (sum % 10)) % 10
}

/** True for a syntactically valid 13-digit EAN-13 (check digit included). */
export function isValidEan13(code: string): boolean {
  if (!/^\d{13}$/.test(code)) return false
  return ean13CheckDigit(code.slice(0, 12)) === Number(code[12])
}

/** 95 module bits (0/1) of a full EAN-13, quiet zones excluded. */
export function ean13Modules(code: string): string {
  if (!isValidEan13(code)) throw new Error(`Not a valid EAN-13: ${code}`)
  const first = code[0]
  const structure = STRUCTURE[first]
  let bits = '101' // start guard
  for (let i = 1; i <= 6; i++) {
    const digit = Number(code[i])
    const set = structure[i - 1]
    bits += set === 'L' ? L[digit] : set === 'G' ? G[digit] : R[digit]
  }
  bits += '01010' // centre guard
  for (let i = 7; i <= 12; i++) {
    bits += R[Number(code[i])]
  }
  bits += '101' // end guard
  return bits
}

export interface Ean13SvgOptions {
  /** Bar height in user units (default 60). */
  height?: number
  /** Width of one module in user units (default 2). */
  moduleWidth?: number
  /** Quiet zone width in modules on each side (default 7, EAN spec is ≥ 11 total). */
  quiet?: number
  /** Print the human-readable digits below the bars (default true). */
  showText?: boolean
  /** Text size in user units (default 12). */
  fontSize?: number
  /** Extra guard-bar extension in user units (default 5). */
  guardExtend?: number
}

/** SVG string of the barcode. viewBox-based, scales to its container width. */
export function ean13Svg(code: string, opts: Ean13SvgOptions = {}): string {
  const height = opts.height ?? 60
  const mw = opts.moduleWidth ?? 2
  const quiet = opts.quiet ?? 7
  const showText = opts.showText ?? true
  const fontSize = opts.fontSize ?? 12
  const guardExtend = opts.guardExtend ?? 5
  const bits = ean13Modules(code)
  const textH = showText ? fontSize + 4 : 0
  const totalW = (bits.length + quiet * 2) * mw
  const totalH = height + textH
  const bars: string[] = []
  let i = 0
  while (i < bits.length) {
    if (bits[i] === '1') {
      let run = 1
      while (i + run < bits.length && bits[i + run] === '1') run++
      const x = (quiet + i) * mw
      // Guard bars (first/last 3 modules and the centre 5) extend lower.
      const isGuard = i < 3 || i >= bits.length - 3 || (i >= 45 && i < 50)
      const h = isGuard ? height + guardExtend : height
      bars.push(`<rect x="${x}" y="0" width="${run * mw}" height="${h}" fill="#000"/>`)
      i += run
    } else {
      i++
    }
  }
  const text = showText
    ? `<text x="${totalW / 2}" y="${height + fontSize + 1}" text-anchor="middle" font-family="monospace" font-size="${fontSize}" letter-spacing="${mw}" fill="#000">${code}</text>`
    : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalW} ${totalH}" width="${totalW}" height="${totalH}" role="img" aria-label="EAN-13 ${code}">${bars.join('')}${text}</svg>`
}

/** Render the module bits to a 1-bit pixel matrix (quiet zones included) for tests. */
export function ean13BitMatrix(code: string, quiet = 11): { rows: number; cols: number; get(x: number, y: number): 0 | 1 } {
  const bits = ean13Modules(code)
  const cols = bits.length + quiet * 2
  const rows = 40
  return {
    rows,
    cols,
    get(x: number, y: number): 0 | 1 {
      if (x < quiet || x >= quiet + bits.length) return 0
      const bit = bits[x - quiet]
      // A bar covers its full column; guard columns keep full height.
      return (bit === '1' ? 1 : 0) as 0 | 1
    }
  }
}
