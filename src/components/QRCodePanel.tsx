import { QRCodeSVG } from 'qrcode.react'
import { Minus, QrCode, SlidersHorizontal, X } from 'lucide-react'
import type { HTMLAttributes } from 'react'

type Props = {
  joinUrl: string
  onClose?: () => void
  onMinimize?: () => void
  qrInteractionProps?: Pick<HTMLAttributes<HTMLDivElement>, 'onDoubleClick'>
  /** Opens and closes the control panel (double-clicking the code does too). */
  onToggleControls?: () => void
  controlsOpen?: boolean
  /** What is running now, e.g. 字幕, 口譯; shown as a dot on the button. */
  liveLabels?: string[]
}

export function QRCodePanel({ joinUrl, onClose, onMinimize, qrInteractionProps, onToggleControls, controlsOpen = false, liveLabels = [] }: Props) {
  return (
    <section className="panel qr-panel">
      <div className="panel-heading">
        <h2>
          <span className="heading-icon">
            <QrCode size={16} />
          </span>加入場次
        </h2>
        {(onMinimize || onClose) && (
          <div
            className="qr-window-actions"
            onDoubleClick={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onPointerUp={(event) => event.stopPropagation()}
          >
            {onMinimize && (
              <button aria-label="最小化" title="最小化" type="button" onClick={onMinimize}>
                <Minus size={18} />
              </button>
            )}
            {onClose && (
              <button aria-label="關閉" title="關閉" type="button" onClick={onClose}>
                <X size={18} />
              </button>
            )}
          </div>
        )}
      </div>
      <div className="qr-box" {...qrInteractionProps}>
        <QRCodeSVG marginSize={2} value={joinUrl} size={172} />
      </div>
      <div className="qr-footer">
        <p className="join-url" title={joinUrl}>{joinUrl}</p>
        {onToggleControls && (
          <button
            aria-expanded={controlsOpen}
            aria-label={controlsOpen ? '收起控制台' : '打開控制台'}
            className={`qr-controls-button${controlsOpen ? ' is-open' : ''}`}
            title={[controlsOpen ? '收起控制台' : '打開控制台', liveLabels.length ? `進行中：${liveLabels.join('、')}` : ''].filter(Boolean).join(' · ')}
            type="button"
            onClick={onToggleControls}
          >
            <SlidersHorizontal size={16} />
            {liveLabels.length > 0 && <span className="qr-live-dot" aria-hidden="true" />}
          </button>
        )}
      </div>
    </section>
  )
}
