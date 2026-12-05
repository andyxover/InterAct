import { Headphones, Radio, VolumeX } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { onLiveEvent, sendLive } from '../lib/liveChannel'
import { isSupabaseConfigured } from '../lib/supabase'
import { participantText } from '../lib/participantI18n'
import type { ParticipantLocale } from '../lib/participantI18n'

// The presenter announces every 8 s; three misses with no connection up means it is gone.
const STATE_STALE_MS = 26_000
const JITTER_BUFFER_MS = 250
const TICK_MS = 3_000
// An offer unanswered this long was lost in transit; send a fresh one.
const OFFER_TIMEOUT_MS = 10_000
// "disconnected" is often a phone changing access points; wait before giving up.
const DISCONNECT_GRACE_MS = 5_000
const ICE_SERVERS = [{ urls: 'stun:stun.l.google.com:19302' }]

// The element that plays the live stream lives in the page, hidden: an
// element that is only held in a variable is fair game for garbage collection
// on some phones, and iOS will not play a stream through one that is not
// attached and marked inline.
function liveAudioElement() {
  const el = document.createElement('audio')
  el.setAttribute('data-interp-live', '')
  el.setAttribute('playsinline', '')
  el.hidden = true
  document.body.appendChild(el)
  return el
}

// A short silent WAV played inside the toggle tap unlocks the audio element
// for later programmatic playback (required by mobile autoplay policies).
function silentWavUrl() {
  const samples = 800
  const buffer = new ArrayBuffer(44 + samples * 2)
  const view = new DataView(buffer)
  const ascii = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index))
  }
  ascii(0, 'RIFF')
  view.setUint32(4, 36 + samples * 2, true)
  ascii(8, 'WAVE')
  ascii(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 16000, true)
  view.setUint32(28, 32000, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  ascii(36, 'data')
  view.setUint32(40, samples * 2, true)
  return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }))
}

type Props = {
  sessionId: string
  participantId: string
  locale: ParticipantLocale
  /** The language the presenter's interpreter is speaking ('en' or 'zh'). */
  language: string
}

/**
 * The presenter's live interpreter, streamed to this phone over WebRTC. The
 * page shows this button only while the presenter is sending the interpreter
 * to phones, and it plays whatever language the presenter chose: the
 * listener's own interface language does not change what is being spoken.
 *
 * A stream the browser refuses to play (autoplay lock after a lock-screen, a
 * Bluetooth switch) shows "tap to resume" on the button instead of going quiet.
 */
export function InterpretationPlayer({ sessionId, participantId, locale, language }: Props) {
  const [enabled, setEnabled] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const [liveStream, setLiveStream] = useState(false)
  const [reconnecting, setReconnecting] = useState(false)
  const liveAudioRef = useRef<HTMLAudioElement | null>(null)

  // --- The live stream from the presenter -----------------------------------
  //
  // Built to survive a classroom: Wi-Fi roaming, a locked screen, a lost
  // signalling message. A connection that goes "disconnected" is given time
  // to recover before it is replaced; a dropped one is replaced on its own,
  // with backoff; an offer nobody answered is retried; and a stream that is
  // connected is trusted over the presenter's keep-alives, so a lost
  // announcement never cuts a working stream.
  useEffect(() => {
    if (!enabled || !isSupabaseConfigured || !sessionId) return
    const wantedLang = language
    let pc: RTCPeerConnection | null = null
    let phase: 'idle' | 'offered' | 'connected' = 'idle'
    let offeredAt = 0
    let lastStateAt = 0
    let offeredLanguage: string | null = null
    let attempts = 0
    let retryTimer = 0
    let graceTimer = 0
    let closed = false

    const setLive = (on: boolean) => {
      setLiveStream(on)
      if (on) setReconnecting(false)
    }

    const scheduleRetry = () => {
      if (closed || retryTimer) return
      attempts += 1
      const delay = Math.min(8000, 500 * 2 ** Math.min(attempts, 4))
      retryTimer = window.setTimeout(() => {
        retryTimer = 0
        if (offeredLanguage === wantedLang) void connect()
        else void sendLive(sessionId, 'rtc-hello', { participantId })
      }, delay)
    }

    // Tear the connection down. `retry` says whether to try again on our own.
    const drop = (retry: boolean) => {
      window.clearTimeout(graceTimer)
      graceTimer = 0
      const current = pc
      pc = null
      phase = 'idle'
      if (current) {
        current.onconnectionstatechange = null
        current.ontrack = null
        current.onicecandidate = null
        current.close()
      }
      const el = liveAudioRef.current
      if (el && el.srcObject) { el.pause(); el.srcObject = null; el.removeAttribute('src') }
      setLive(false)
      if (retry && !closed) {
        setReconnecting(true)
        scheduleRetry()
      } else {
        setReconnecting(false)
      }
    }

    const playStream = (stream: MediaStream) => {
      if (!liveAudioRef.current) liveAudioRef.current = liveAudioElement()
      const el = liveAudioRef.current
      el.srcObject = stream
      el.autoplay = true
      el.muted = false
      el.volume = 1
      void el.play().then(() => { setBlocked(false); setLive(true) }).catch((caught: unknown) => {
        const name = caught instanceof Error ? caught.name : ''
        if (name === 'NotAllowedError') setBlocked(true)
      })
    }

    const connect = async () => {
      if (closed || pc) return
      const next = new RTCPeerConnection({ iceServers: ICE_SERVERS })
      pc = next
      phase = 'offered'
      offeredAt = Date.now()
      const transceiver = next.addTransceiver('audio', { direction: 'recvonly' })
      // School Wi-Fi is bursty. A slightly deeper jitter buffer (a quarter
      // second) trades a little delay for speech without dropouts.
      try {
        const receiver = transceiver.receiver as unknown as Record<string, unknown>
        if ('jitterBufferTarget' in receiver) receiver.jitterBufferTarget = JITTER_BUFFER_MS
        else if ('playoutDelayHint' in receiver) receiver.playoutDelayHint = JITTER_BUFFER_MS / 1000
      } catch { /* older browsers: keep their default */ }
      next.onicecandidate = (event) => {
        if (!event.candidate) return
        void sendLive(sessionId, 'rtc-ice', { participantId, to: 'presenter', candidate: event.candidate.toJSON() })
      }
      next.ontrack = (event) => {
        if (next !== pc) return
        const track = event.track
        // The track itself is the surest sign of life: it ends when the
        // presenter's side goes away, and goes mute when packets stop.
        track.onended = () => { if (next === pc) drop(true) }
        track.onmute = () => {
          if (next !== pc || graceTimer) return
          graceTimer = window.setTimeout(() => { graceTimer = 0; if (next === pc && track.muted) drop(true) }, DISCONNECT_GRACE_MS)
        }
        track.onunmute = () => { window.clearTimeout(graceTimer); graceTimer = 0 }
        playStream(event.streams[0] ?? new MediaStream([track]))
      }
      next.onconnectionstatechange = () => {
        if (next !== pc) return
        const state = next.connectionState
        if (state === 'connected') {
          phase = 'connected'
          attempts = 0
          window.clearTimeout(graceTimer)
          graceTimer = 0
          setReconnecting(false)
          // Audio may have been paused while the link was down.
          const el = liveAudioRef.current
          if (el?.srcObject && el.paused) void el.play().catch(() => null)
        } else if (state === 'disconnected') {
          // Usually a phone changing access points or waking up; give it a
          // moment to come back before starting over.
          if (!graceTimer) graceTimer = window.setTimeout(() => { graceTimer = 0; if (next === pc && next.connectionState !== 'connected') drop(true) }, DISCONNECT_GRACE_MS)
        } else if (state === 'failed' || state === 'closed') {
          drop(true)
        }
      }
      try {
        const offer = await next.createOffer()
        await next.setLocalDescription(offer)
        await sendLive(sessionId, 'rtc-offer', { participantId, lang: wantedLang, sdp: offer.sdp })
      } catch {
        drop(true)
      }
    }

    const offAnswer = onLiveEvent(sessionId, 'rtc-answer', (payload) => {
      const { participantId: target, sdp, error } = (payload ?? {}) as { participantId?: unknown; sdp?: unknown; error?: unknown }
      if (target !== participantId || !pc) return
      if (typeof error === 'string' || typeof sdp !== 'string') { drop(error === 'full'); return }
      void pc.setRemoteDescription({ type: 'answer', sdp }).catch(() => drop(true))
    })
    const offIce = onLiveEvent(sessionId, 'rtc-ice', (payload) => {
      const { participantId: target, to, candidate } = (payload ?? {}) as { participantId?: unknown; to?: unknown; candidate?: RTCIceCandidateInit }
      if (to !== 'participant' || target !== participantId || !candidate || !pc) return
      void pc.addIceCandidate(candidate).catch(() => null)
    })
    const offState = onLiveEvent(sessionId, 'interp-state', (payload) => {
      const { on, language } = (payload ?? {}) as { on?: unknown; language?: unknown }
      lastStateAt = Date.now()
      offeredLanguage = on === true && typeof language === 'string' ? language : null
      if (offeredLanguage === wantedLang) {
        if (!pc) void connect()
      } else if (pc) {
        // The presenter stopped, or switched language: nothing to reconnect to.
        drop(false)
      }
    })

    void sendLive(sessionId, 'rtc-hello', { participantId })
    const tick = window.setInterval(() => {
      const now = Date.now()
      if (!pc) {
        void sendLive(sessionId, 'rtc-hello', { participantId })
        return
      }
      // An offer nobody answered: the message was lost, or the presenter was
      // between connections. Start over.
      if (phase === 'offered' && now - offeredAt > OFFER_TIMEOUT_MS) drop(true)
      // A connection closed without an event (it happens): start over.
      if (pc.connectionState === 'closed' || pc.connectionState === 'failed') drop(true)
      // Only a connection that is NOT up leans on the presenter's keep-alives;
      // a connected stream is its own proof of life.
      if (phase !== 'connected' && lastStateAt && now - lastStateAt > STATE_STALE_MS) drop(false)
    }, TICK_MS)

    // Coming back from a locked screen or another app: resume whatever the
    // browser paused, and reconnect if the link did not survive.
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      const el = liveAudioRef.current
      if (pc?.connectionState === 'connected') {
        if (el?.srcObject && el.paused) void el.play().catch(() => null)
      } else if (!pc) {
        void sendLive(sessionId, 'rtc-hello', { participantId })
      }
    }
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      closed = true
      window.clearInterval(tick)
      window.clearTimeout(retryTimer)
      window.clearTimeout(graceTimer)
      document.removeEventListener('visibilitychange', onVisible)
      offAnswer()
      offIce()
      offState()
      void sendLive(sessionId, 'rtc-bye', { participantId })
      drop(false)
      setReconnecting(false)
    }
  }, [enabled, language, participantId, sessionId])

  function unlock() {
    // A short silent sound played inside the tap unlocks the element for the
    // stream that arrives later (mobile autoplay rules).
    if (!liveAudioRef.current) liveAudioRef.current = liveAudioElement()
    const liveEl = liveAudioRef.current
    if (liveEl.srcObject) return
    const url = silentWavUrl()
    liveEl.src = url
    void liveEl.play().catch(() => null)
    window.setTimeout(() => {
      if (!liveEl.srcObject) liveEl.removeAttribute('src')
      URL.revokeObjectURL(url)
    }, 2500)
  }

  function toggle() {
    if (blocked && enabled) {
      setBlocked(false)
      const liveEl = liveAudioRef.current
      if (liveEl?.srcObject) void liveEl.play().then(() => setLiveStream(true)).catch(() => setBlocked(true))
      return
    }
    if (!enabled) unlock()
    setBlocked(false)
    setEnabled((current) => !current)
  }

  const languageName = participantText(locale, language === 'en' ? 'english' : 'chinese')
  const label = blocked
    ? participantText(locale, 'interpretationBlocked')
    : !enabled
      ? `${participantText(locale, 'interpretation')} · ${languageName}`
      : liveStream
        ? participantText(locale, 'interpretationLive')
        : reconnecting
          ? participantText(locale, 'interpretationReconnecting')
          : participantText(locale, 'interpretationConnecting')

  return (
    <button
      aria-pressed={enabled}
      className={`listen-button interpretation-toggle${enabled ? ' is-active' : ''}${blocked ? ' is-blocked' : ''}${liveStream ? ' is-speaking is-live' : ''}${reconnecting && !liveStream ? ' is-reconnecting' : ''}`}
      title={participantText(locale, 'interpretationHint')}
      type="button"
      onClick={toggle}
    >
      {blocked ? <VolumeX size={17} /> : liveStream ? <Radio size={17} /> : <Headphones size={17} />}
      <span>{label}</span>
    </button>
  )
}
