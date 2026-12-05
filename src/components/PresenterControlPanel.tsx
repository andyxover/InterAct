import type { CaptionStatus } from '../lib/liveCaptions'
import { BellRing, Captions, CaptionsOff, Cloud, Dice5, DoorOpen, Eye, EyeOff, Headphones, Languages, MessageSquare, Mic, MonitorUp, RefreshCw, Send, Shapes, Sparkles, Square, Users } from 'lucide-react'
import type { InputDevice, InterpreterLanguage, InterpreterOutput, InterpreterProvider, InterpreterStatus, InterpreterVoice, OutputDevice } from '../lib/liveInterpreter'
import type { Session } from '../types'
import { MicMeter } from './MicMeter'
import type { MeterActivity } from './MicMeter'

/** Voices the fixed-voice interpreter can read in, with a word on each. */
export const STEADY_VOICES: Array<{ value: string; label: string }> = [
  { value: 'marin', label: 'Marin · 沉穩女聲' },
  { value: 'cedar', label: 'Cedar · 沉穩男聲' },
  { value: 'coral', label: 'Coral · 親切女聲' },
  { value: 'sage', label: 'Sage · 平和女聲' },
  { value: 'alloy', label: 'Alloy · 中性' },
  { value: 'echo', label: 'Echo · 清亮男聲' },
  { value: 'onyx', label: 'Onyx · 低沉男聲' },
  { value: 'nova', label: 'Nova · 明亮女聲' },
  { value: 'shimmer', label: 'Shimmer · 柔和女聲' },
]

/** Ready-made manners; the presenter can also write their own. */
export const TONE_PRESETS: Array<{ label: string; text: string }> = [
  { label: '平穩清楚', text: 'A calm, steady classroom interpreter: even pace, clear diction, unhurried, the same manner for every sentence.' },
  { label: '親切溫和', text: 'Warm and friendly, like a patient teacher explaining to a small class; gentle, encouraging, never rushed.' },
  { label: '有精神', text: 'Bright and energetic, upbeat and engaging, keeping the class awake without shouting; consistent from sentence to sentence.' },
  { label: '新聞播報', text: 'A neutral newsreader: measured, professional, evenly paced, no emotion beyond the words themselves.' },
]

export type CaptionDisplay = 'zh' | 'en' | 'both'
export type CaptionSize = 'sm' | 'md' | 'lg'
export type CaptionStyle = 'dark' | 'light' | 'plain'

const CAPTION_DISPLAY_OPTIONS: Array<{ value: CaptionDisplay; label: string }> = [
  { value: 'zh', label: '中' },
  { value: 'en', label: '英' },
  { value: 'both', label: '中英' },
]

const CAPTION_SIZE_OPTIONS: Array<{ value: CaptionSize; label: string }> = [
  { value: 'sm', label: '小' },
  { value: 'md', label: '中' },
  { value: 'lg', label: '大' },
]

const CAPTION_STYLE_OPTIONS: Array<{ value: CaptionStyle; label: string }> = [
  { value: 'dark', label: '深色底' },
  { value: 'light', label: '淺色底' },
  { value: 'plain', label: '無底色' },
]

type Props = {
  session: Session
  onlineCount: number
  busy: boolean
  buzzerActive: boolean
  captionsEnabled: boolean
  captionStatus: CaptionStatus
  interpreterEnabled: boolean
  interpreterStatus: InterpreterStatus
  interpreterLanguage: InterpreterLanguage
  onChangeInterpreterLanguage: (language: InterpreterLanguage) => void
  interpreterOutput: InterpreterOutput
  onChangeInterpreterOutputMode: (output: InterpreterOutput) => void
  interpreterOutputId: string
  interpreterOutputs: OutputDevice[]
  onChangeInterpreterOutput: (deviceId: string) => void
  onRefreshInterpreterOutputs: () => void
  interpreterText: string
  onToggleInterpreter: () => void
  /** The microphone both captions and the interpreter listen to. */
  inputDeviceId: string
  inputDevices: InputDevice[]
  onChangeInputDevice: (deviceId: string) => void
  onRefreshInputDevices: () => void
  interpreterVoice: InterpreterVoice
  onChangeInterpreterVoice: (voice: InterpreterVoice) => void
  interpreterEngine: InterpreterProvider
  onChangeInterpreterEngine: (engine: InterpreterProvider) => void
  steadyVoice: string
  onChangeSteadyVoice: (voice: string) => void
  interpreterTone: string
  onChangeInterpreterTone: (tone: string) => void
  /** Microphone level and the pipeline's latest step, for the meters. */
  captionLevel: number
  captionActivity: { kind: MeterActivity; at: number } | null
  interpreterLevel: number
  interpreterActivity: { kind: MeterActivity; at: number } | null
  captionDisplay: CaptionDisplay
  onChangeCaptionDisplay: (display: CaptionDisplay) => void
  captionSize: CaptionSize
  onChangeCaptionSize: (size: CaptionSize) => void
  captionStyle: CaptionStyle
  onChangeCaptionStyle: (style: CaptionStyle) => void
  captionVocabulary: string
  onChangeCaptionVocabulary: (vocabulary: string) => void
  onToggleDanmaku: () => void
  onToggleAnonymous: () => void
  onToggleCaptions: () => void
  onCaptureScreen?: () => void
  onDrawLottery: () => void
  onStartBuzzer: () => void
  onOpenTextDispatch: () => void
  onOpenWordCloud: () => void
  onStopQuestion: () => void
  onGenerateExitTicket: () => void
  onEndClass: () => void
}

export function PresenterControlPanel({
  session,
  onlineCount,
  busy,
  buzzerActive,
  captionsEnabled,
  captionStatus,
  interpreterEnabled,
  interpreterStatus,
  interpreterLanguage,
  onChangeInterpreterLanguage,
  interpreterOutput,
  onChangeInterpreterOutputMode,
  interpreterOutputId,
  interpreterOutputs,
  onChangeInterpreterOutput,
  onRefreshInterpreterOutputs,
  interpreterText,
  onToggleInterpreter,
  inputDeviceId,
  inputDevices,
  onChangeInputDevice,
  onRefreshInputDevices,
  interpreterVoice,
  onChangeInterpreterVoice,
  interpreterEngine,
  onChangeInterpreterEngine,
  steadyVoice,
  onChangeSteadyVoice,
  interpreterTone,
  onChangeInterpreterTone,
  captionLevel,
  captionActivity,
  interpreterLevel,
  interpreterActivity,
  captionDisplay,
  onChangeCaptionDisplay,
  captionSize,
  onChangeCaptionSize,
  captionStyle,
  onChangeCaptionStyle,
  captionVocabulary,
  onChangeCaptionVocabulary,
  onToggleDanmaku,
  onToggleAnonymous,
  onToggleCaptions,
  onCaptureScreen,
  onDrawLottery,
  onStartBuzzer,
  onOpenTextDispatch,
  onOpenWordCloud,
  onStopQuestion,
  onGenerateExitTicket,
  onEndClass,
}: Props) {
  const interpreterLive = interpreterEnabled && interpreterStatus.state === 'live'
  const outputLabel = interpreterOutputs.find((d) => d.deviceId === interpreterOutputId)?.label ?? '系統預設輸出'

  return (
    <section className="panel control-panel">
      <div className="metric-row">
        <div className="metric">
          <span className="metric-icon"><Users size={18} /></span>
          <span>{onlineCount} 人在線</span>
        </div>
        <div className="metric-actions">
          <button
            aria-label="開始搶答"
            className={`ghost-button metric-action energy-action buzzer-menu-button${buzzerActive ? ' active' : ''}`}
            disabled={busy || !onlineCount}
            title={onlineCount ? (buzzerActive ? '重新開始搶答' : '開始搶答') : '目前沒有在線學員'}
            type="button"
            onClick={onStartBuzzer}
          >
            <BellRing size={19} />
          </button>
          <button
            aria-label="抽籤"
            className="ghost-button metric-action energy-action"
            disabled={busy || !onlineCount}
            title={onlineCount ? '從在線學員中抽籤' : '目前沒有在線學員'}
            type="button"
            onClick={onDrawLottery}
          >
            <Dice5 size={19} />
          </button>
        </div>
      </div>

      {session.current_question_id && (
        <button className="stop-question-button stop-question-banner" type="button" onClick={onStopQuestion} disabled={busy}>
          <Square size={16} />
          停止作答
        </button>
      )}

      <div className="control-section">
        <p className="control-section-label"><Languages size={15} />語言</p>

        <div className={`feature-card${captionsEnabled ? ' is-on' : ''}`}>
          <button
            aria-pressed={captionsEnabled}
            className={`feature-switch${captionsEnabled ? ' is-active' : ''}`}
            type="button"
            onClick={onToggleCaptions}
            disabled={busy}
          >
            {captionsEnabled ? <Captions size={17} /> : <CaptionsOff size={17} />}
            <span className="feature-switch-text">
              <strong>字幕</strong>
              <small>中英字幕上大螢幕，學員手機可看逐字稿</small>
            </span>
            <b>{captionsEnabled ? '開啟' : '關閉'}</b>
          </button>
          {(captionsEnabled || captionStatus.state === 'error') && (
            <p className={`caption-status caption-status-${captionStatus.state}`} role="status">
              <span className="caption-status-dot" aria-hidden="true" />
              {captionStatus.state === 'connecting' && '連線中…'}
              {captionStatus.state === 'live' && '字幕直播中'}
              {captionStatus.state === 'reconnecting' && `重新連線中（第 ${captionStatus.attempt} 次）…`}
              {captionStatus.state === 'silent' && '沒有收到聲音，請檢查麥克風'}
              {captionStatus.state === 'error' && `字幕發生問題：${captionStatus.message}`}
              {captionStatus.state === 'off' && '字幕已關閉'}
            </p>
          )}
          {captionsEnabled && (
            <>
              <MicMeter level={captionLevel} activity={captionActivity} stages={['hearing', 'transcribing', 'translating']} />
              <details className="control-more">
                <summary>字幕外觀與關鍵詞</summary>
                <ChoiceRow label="語言" options={CAPTION_DISPLAY_OPTIONS} value={captionDisplay} onChange={onChangeCaptionDisplay} />
                <ChoiceRow label="大小" options={CAPTION_SIZE_OPTIONS} value={captionSize} onChange={onChangeCaptionSize} />
                <ChoiceRow label="樣式" options={CAPTION_STYLE_OPTIONS} value={captionStyle} onChange={onChangeCaptionStyle} />
                <label className="caption-vocab-row">
                  <span className="caption-display-label">關鍵詞</span>
                  <input
                    className="caption-vocab-input"
                    maxLength={600}
                    placeholder="專有名詞，逗號分隔；下次開字幕生效"
                    type="text"
                    value={captionVocabulary}
                    onChange={(event) => onChangeCaptionVocabulary(event.target.value)}
                  />
                </label>
              </details>
            </>
          )}
        </div>

        <div className={`feature-card${interpreterEnabled ? ' is-on' : ''}`}>
          <button
            aria-pressed={interpreterEnabled}
            className={`feature-switch${interpreterEnabled ? ' is-active' : ''}`}
            type="button"
            onClick={onToggleInterpreter}
            disabled={busy}
          >
            <Headphones size={17} />
            <span className="feature-switch-text">
              <strong>即時口譯</strong>
              <small>把你的話翻成語音，送到耳機或學員手機</small>
            </span>
            <b>{interpreterEnabled ? '開啟' : '關閉'}</b>
          </button>
          {(interpreterEnabled || interpreterStatus.state === 'error') && (
            <p className={`caption-status caption-status-${interpreterStatus.state}`} role="status">
              <span className="caption-status-dot" aria-hidden="true" />
              {interpreterStatus.state === 'connecting' && '連線中…'}
              {interpreterStatus.state === 'live' && [
                '口譯直播中',
                interpreterOutput !== 'phones' ? `· ${outputLabel}` : '',
                interpreterOutput !== 'device' ? `· ${interpreterStatus.listeners} 支手機收聽` : '',
              ].filter(Boolean).join(' ')}
              {interpreterStatus.state === 'reconnecting' && `重新連線中（第 ${interpreterStatus.attempt} 次）…`}
              {interpreterStatus.state === 'silent' && '沒有收到聲音，請檢查麥克風'}
              {interpreterStatus.state === 'error' && `口譯發生問題：${interpreterStatus.message}`}
              {interpreterStatus.state === 'off' && '口譯已關閉'}
            </p>
          )}
          {interpreterEnabled && (
            <>
              <MicMeter level={interpreterLevel} activity={interpreterActivity} stages={['hearing', 'translating', 'speaking']} />
              <ChoiceRow
                label="翻成"
                options={[{ value: 'en', label: '英文' }, { value: 'zh', label: '中文' }] as Array<{ value: InterpreterLanguage; label: string }>}
                value={interpreterLanguage}
                onChange={onChangeInterpreterLanguage}
              />
              <ChoiceRow
                label="送到"
                options={[{ value: 'phones', label: '學員手機' }, { value: 'device', label: '耳機 / SKAA' }, { value: 'both', label: '兩者' }] as Array<{ value: InterpreterOutput; label: string }>}
                value={interpreterOutput}
                onChange={onChangeInterpreterOutputMode}
              />
              <p className="caption-hint">
                {interpreterOutput === 'device'
                  ? '學員手機不會出現收聽按鈕。'
                  : `學員手機會出現「收聽口譯」按鈕${interpreterLive ? '' : '（口譯連上後）'}。`}
              </p>
              {interpreterText && <p className="interp-text" aria-live="polite">{interpreterText}</p>}
              <details className="control-more">
                <summary>翻譯引擎、聲音與輸出裝置</summary>
                <ChoiceRow
                  label="引擎"
                  options={[{ value: 'openai', label: '跟得上' }, { value: 'gemini', label: '較精準' }] as Array<{ value: InterpreterProvider; label: string }>}
                  value={interpreterEngine}
                  onChange={onChangeInterpreterEngine}
                />
                <p className="caption-hint">
                  {interpreterEngine === 'openai'
                    ? '落後約 3 秒，連續講課也跟得上。偶爾會精簡句子。'
                    : '用詞較完整，但說得比你慢，講越久落後越多（連講一分鐘約落後 40 秒）。適合短句、有停頓的場合。'}
                </p>
                {interpreterOutput !== 'phones' && (
                  <>
                    <label className="caption-vocab-row">
                      <span className="caption-display-label">輸出到</span>
                      <select
                        className="caption-vocab-input"
                        value={interpreterOutputId}
                        onChange={(event) => onChangeInterpreterOutput(event.target.value)}
                      >
                        <option value="">系統預設輸出</option>
                        {interpreterOutputs.filter((d) => d.deviceId && d.deviceId !== 'default').map((device) => (
                          <option key={device.deviceId} value={device.deviceId}>{device.label}</option>
                        ))}
                      </select>
                      <button aria-label="重新整理輸出裝置" className="ghost-button caption-refresh" title="重新整理輸出裝置" type="button" onClick={onRefreshInterpreterOutputs}>
                        <RefreshCw size={14} />
                      </button>
                    </label>
                    <p className="caption-hint">選 SKAA 發射器。別選教室喇叭，麥克風會把口譯收回去再翻一次。</p>
                  </>
                )}
                <ChoiceRow
                  label="聲音"
                  options={[{ value: 'adaptive', label: '跟隨講者' }, { value: 'steady', label: '固定聲音' }] as Array<{ value: InterpreterVoice; label: string }>}
                  value={interpreterVoice}
                  onChange={onChangeInterpreterVoice}
                />
                {interpreterVoice === 'adaptive' ? (
                  <p className="caption-hint">最快，語氣隨你起伏。</p>
                ) : (
                  <>
                    <p className="caption-hint">同一個聲音、同一種語氣，慢約一秒。</p>
                    <label className="caption-vocab-row">
                      <span className="caption-display-label">聲音</span>
                      <select className="caption-vocab-input" value={steadyVoice} onChange={(event) => onChangeSteadyVoice(event.target.value)}>
                        {STEADY_VOICES.map((voice) => <option key={voice.value} value={voice.value}>{voice.label}</option>)}
                      </select>
                    </label>
                    <div className="voice-tone-row">
                      <span className="caption-display-label">語氣</span>
                      <div className="voice-tone-presets" role="group" aria-label="語氣範本">
                        {TONE_PRESETS.map((preset) => (
                          <button
                            key={preset.label}
                            aria-pressed={interpreterTone === preset.text}
                            className={`caption-display-option${interpreterTone === preset.text ? ' is-active' : ''}`}
                            type="button"
                            onClick={() => onChangeInterpreterTone(preset.text)}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                      <textarea
                        aria-label="口譯語氣（可自行描述）"
                        className="voice-tone-input"
                        maxLength={400}
                        placeholder="或自己寫，例如「像廣播主持人，親切、慢一點」。下一句生效。"
                        value={interpreterTone}
                        onChange={(event) => onChangeInterpreterTone(event.target.value)}
                      />
                    </div>
                  </>
                )}
              </details>
            </>
          )}
        </div>

        <label className="caption-vocab-row mic-row">
          <span className="caption-display-label"><Mic size={14} /> 麥克風</span>
          <select
            className="caption-vocab-input"
            value={inputDeviceId}
            onChange={(event) => onChangeInputDevice(event.target.value)}
          >
            <option value="">系統預設麥克風</option>
            {inputDevices.filter((d) => d.deviceId && d.deviceId !== 'default').map((device) => (
              <option key={device.deviceId} value={device.deviceId}>{device.label}</option>
            ))}
          </select>
          <button aria-label="重新整理麥克風清單" className="ghost-button caption-refresh" title="重新整理麥克風清單" type="button" onClick={onRefreshInputDevices}>
            <RefreshCw size={14} />
          </button>
        </label>
      </div>

      <div className="control-section">
        <p className="control-section-label"><Shapes size={15} />互動</p>
        <div className="control-toggle-row">
          <button
            aria-pressed={session.danmaku_enabled}
            className={`control-toggle${session.danmaku_enabled ? ' is-active' : ''}`}
            title="開啟後，學員可以傳訊息，訊息會飄過大螢幕"
            type="button"
            onClick={onToggleDanmaku}
            disabled={busy}
          >
            {session.danmaku_enabled ? <Eye size={16} /> : <EyeOff size={16} />}
            <span>學員留言</span>
            <b>{session.danmaku_enabled ? '開啟' : '關閉'}</b>
          </button>
          <button
            aria-pressed={session.anonymous_enabled}
            className={`control-toggle${session.anonymous_enabled ? ' is-active' : ''}`}
            title="開啟後，留言與作答結果都不顯示學員姓名"
            type="button"
            onClick={onToggleAnonymous}
            disabled={busy}
          >
            <MessageSquare size={16} />
            <span>隱藏姓名</span>
            <b>{session.anonymous_enabled ? '開啟' : '關閉'}</b>
          </button>
        </div>
        <div className="control-action-grid">
          {onCaptureScreen && (
            <button className="control-action share-action" type="button" onClick={onCaptureScreen} disabled={busy}>
              <span className="control-action-icon"><MonitorUp size={18} /></span>
              截圖出題
            </button>
          )}
          <button className="control-action share-action" type="button" onClick={onOpenTextDispatch} disabled={busy}>
            <span className="control-action-icon"><Send size={18} /></span>
            傳文字或連結
          </button>
          <button className="control-action energy-control-action" type="button" onClick={onOpenWordCloud} disabled={busy}>
            <span className="control-action-icon"><Cloud size={18} /></span>
            留言文字雲
          </button>
        </div>
      </div>

      <div className="control-section">
        <p className="control-section-label"><Sparkles size={15} />收尾</p>
        <button className="exit-ticket-button" type="button" onClick={onGenerateExitTicket} disabled={busy || Boolean(session.exit_ticket_prompt)}>
          <Sparkles size={17} />
          {session.exit_ticket_prompt ? 'Exit Ticket 已派送' : 'AI 生成 Exit Ticket'}
        </button>
        <button className="end-class-button" type="button" onClick={onEndClass} disabled={busy}>
          <DoorOpen size={16} />
          下課並產生報告
        </button>
      </div>
    </section>
  )
}

/** A short row of mutually exclusive choices. */
function ChoiceRow<T extends string>({ label, options, value, onChange }: {
  label: string
  options: Array<{ value: T; label: string }>
  value: T
  onChange: (value: T) => void
}) {
  return (
    <div className="caption-display-row" role="radiogroup" aria-label={label}>
      <span className="caption-display-label">{label}</span>
      {options.map((option) => (
        <button
          key={option.value}
          aria-checked={value === option.value}
          className={`caption-display-option${value === option.value ? ' is-active' : ''}`}
          role="radio"
          type="button"
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}
