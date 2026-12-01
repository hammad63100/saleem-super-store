// ─── Camera barcode scanner modal (feature pack: barcode scanning) ───────────
// Live camera decoding via @zxing/browser (EAN-13/UPC/EAN-8/Code128), a
// decode-from-photo fallback for USB webcams without preview, and a manual
// entry field. Resolved codes beep and flow into the POS cart.
import React, { useEffect, useRef, useState } from 'react'
import { BrowserMultiFormatReader } from '@zxing/browser'
import type { IScannerControls } from '@zxing/browser'
import { DecodeHintType, BarcodeFormat } from '@zxing/library'
import { Modal, toast } from './ui'
import { beepOk, beepErr } from '../lib/beep'
import { ean13Svg } from '../lib/ean13'

export default function ScanModal(props: {
  onCode: (code: string) => void
  onClose: () => void
}): React.ReactElement {
  const videoRef = useRef<HTMLVideoElement>(null)
  const controlsRef = useRef<IScannerControls | null>(null)
  const [cameraState, setCameraState] = useState<'starting' | 'running' | 'error' | 'idle'>('idle')
  const [cameraError, setCameraError] = useState('')
  const [lastFrame, setLastFrame] = useState('')
  const [manual, setManual] = useState('')

  const stop = (): void => {
    controlsRef.current?.stop()
    controlsRef.current = null
    const stream = videoRef.current?.srcObject as MediaStream | null
    stream?.getTracks().forEach((t) => t.stop())
    if (videoRef.current) videoRef.current.srcObject = null
  }

  const accept = (code: string): void => {
    beepOk()
    setLastFrame(code)
    props.onCode(code)
  }

  const startCamera = (): void => {
    setCameraState('starting')
    setCameraError('')
    const hints = new Map()
    hints.set(DecodeHintType.POSSIBLE_FORMATS, [
      BarcodeFormat.EAN_13,
      BarcodeFormat.EAN_8,
      BarcodeFormat.UPC_A,
      BarcodeFormat.UPC_E,
      BarcodeFormat.CODE_128,
      BarcodeFormat.CODE_39
    ])
    const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 120 })
    reader
      .decodeFromVideoDevice(undefined, videoRef.current ?? undefined, (result, err, controls) => {
        controlsRef.current = controls
        if (result) {
          setCameraState('running')
          accept(result.getText())
          return
        }
        if (err && (err as Error & { name?: string }).name === 'NotAllowedError') {
          setCameraState('error')
          setCameraError('Camera permission was denied. Allow camera access or use “Scan from photo”.')
        }
      })
      .then(() => {
        setCameraState((s) => (s === 'starting' ? 'running' : s))
      })
      .catch((err: Error) => {
        setCameraState('error')
        setCameraError(
          err?.message?.includes('Permission')
            ? 'Camera permission denied. Allow camera access or use “Scan from photo”.'
            : `No usable camera was found (${err.message}). Connect a USB camera or use “Scan from photo” / a hardware scanner.`
        )
        beepErr()
      })
  }

  useEffect(() => {
    return () => stop()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Dev/test hook: decodes any image (data URL) through the same reader path
  // the camera loop uses; lets the E2E harness prove the pipeline end-to-end.
  useEffect(() => {
    ;(window as unknown as Record<string, unknown>).__sssDecodeImage = async (dataUrl: string): Promise<string> => {
      const hints = new Map()
      hints.set(DecodeHintType.POSSIBLE_FORMATS, [
        BarcodeFormat.EAN_13,
        BarcodeFormat.EAN_8,
        BarcodeFormat.UPC_A,
        BarcodeFormat.UPC_E,
        BarcodeFormat.CODE_128,
        BarcodeFormat.CODE_39
      ])
      const reader = new BrowserMultiFormatReader(hints)
      const result = await reader.decodeFromImageUrl(dataUrl)
      return result.getText()
    }
    ;(window as unknown as Record<string, unknown>).__sssEan13Svg = (code: string): string => ean13Svg(code)
    return () => {
      delete (window as unknown as Record<string, unknown>).__sssDecodeImage
      delete (window as unknown as Record<string, unknown>).__sssEan13Svg
    }
  }, [])

  const onPickImage = (file: File): void => {
    const reader = new FileReader()
    reader.onload = (): void => {
      const url = String(reader.result)
      const r = new BrowserMultiFormatReader()
      r.decodeFromImageUrl(url)
        .then((result) => {
          accept(result.getText())
          toast(`Decoded from photo: ${result.getText()}`, 'ok')
        })
        .catch(() => {
          beepErr()
          toast('No barcode found in that photo. Hold the label flat and fill the frame.', 'err')
        })
    }
    reader.readAsDataURL(file)
  }

  return (
    <Modal
      title="Scan barcode"
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={() => { stop(); props.onClose() }}>
            Close
          </button>
        </>
      }
    >
      <div className="scan-stage">
        <div className="scan-video-wrap">
          <video ref={videoRef} className="scan-video" muted playsInline />
          {cameraState !== 'running' ? (
            <div className="scan-overlay">
              {cameraState === 'error' ? (
                <div className="scan-msg err">{cameraError}</div>
              ) : (
                <div className="scan-msg">
                  {cameraState === 'starting' ? 'Starting camera…' : 'Camera is off'}
                </div>
              )}
            </div>
          ) : null}
        </div>
        <div className="scan-actions">
          {cameraState === 'running' ? (
            <button className="btn" onClick={() => { stop(); setCameraState('idle') }}>
              ⏹ Stop camera
            </button>
          ) : (
            <button className="btn primary" onClick={startCamera}>
              ▶ Start camera
            </button>
          )}
          <label className="btn" style={{ cursor: 'pointer' }}>
            🖼 Scan from photo
            <input
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) onPickImage(f)
                e.currentTarget.value = ''
              }}
            />
          </label>
          <form
            style={{ display: 'flex', gap: 8, flex: 1 }}
            onSubmit={(e) => {
              e.preventDefault()
              const code = manual.trim()
              if (!code) return
              accept(code)
              setManual('')
            }}
          >
            <input
              className="input mono"
              style={{ flex: 1 }}
              placeholder="…or type the code"
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              autoFocus
            />
            <button className="btn" type="submit">
              Add
            </button>
          </form>
        </div>
        <div className="scan-note">
          Hardware scanners also work anywhere on the POS screen — just scan into it.
          {lastFrame ? <span className="chip ok">Last scan: <b className="mono">{lastFrame}</b></span> : null}
        </div>
      </div>
    </Modal>
  )
}
