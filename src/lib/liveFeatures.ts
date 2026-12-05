import { useEffect, useState } from 'react'
import { onLiveEvent, sendLive, subscribeLiveFinals, subscribeLivePartials } from './liveChannel'

// What the presenter has switched on right now, so a listener's page shows
// only the controls that will do something: the transcript while captions are
// running, the listen button while the interpreter is sent to phones.
//
// The presenter announces `features` on every change, every few seconds while
// anything is on, and whenever a page says `features-hello`. The interpreter
// announces itself separately (`interp-state`), as it always has.

export const FEATURES_HEARTBEAT_MS = 8_000
// Three missed heartbeats and the presenter is gone.
const ANNOUNCE_STALE_MS = 26_000
// Presenters older than 1.3 do not announce captions; for them, caption text
// arriving is the signal, and a pause in speech is not the end of captions.
const ACTIVITY_STALE_MS = 5 * 60_000
const TICK_MS = 4_000

export type LiveFeatures = {
  captions: boolean
  /** The language the interpreter is speaking to phones, or null when it is not. */
  interpreterLanguage: string | null
}

/** Presenter side: announce whether captions are running. */
export function announceFeatures(sessionId: string, captions: boolean) {
  void sendLive(sessionId, 'features', { captions })
}

/** Listener side: what is live in this session now. */
export function useLiveFeatures(sessionId: string): LiveFeatures {
  const [captions, setCaptions] = useState(false)
  const [interpreterLanguage, setInterpreterLanguage] = useState<string | null>(null)

  useEffect(() => {
    if (!sessionId) return
    let announced: boolean | null = null
    // A presenter that announces is trusted alone; activity only stands in
    // for one that never has.
    let everAnnounced = false
    let announcedAt = 0
    let activityAt = 0
    let interpAt = 0
    let interpLanguage: string | null = null

    const recompute = () => {
      const now = Date.now()
      if (announced !== null && now - announcedAt > ANNOUNCE_STALE_MS) announced = null
      const fromActivity = activityAt > 0 && now - activityAt < ACTIVITY_STALE_MS
      setCaptions(announced ?? (everAnnounced ? false : fromActivity))
      if (interpLanguage && now - interpAt > ANNOUNCE_STALE_MS) interpLanguage = null
      setInterpreterLanguage(interpLanguage)
    }

    const offFeatures = onLiveEvent(sessionId, 'features', (payload) => {
      announced = (payload as { captions?: unknown } | null)?.captions === true
      announcedAt = Date.now()
      everAnnounced = true
      recompute()
    })
    const offInterp = onLiveEvent(sessionId, 'interp-state', (payload) => {
      const { on, language } = (payload ?? {}) as { on?: unknown; language?: unknown }
      interpLanguage = on === true && typeof language === 'string' ? language : null
      interpAt = Date.now()
      recompute()
    })
    const onActivity = () => {
      activityAt = Date.now()
      if (announced === null) recompute()
    }
    const offPartials = subscribeLivePartials(sessionId, (partial) => { if (partial.text) onActivity() })
    const offFinals = subscribeLiveFinals(sessionId, onActivity)

    // Ask the presenter (and its interpreter) to say what is on.
    void sendLive(sessionId, 'features-hello', {})
    void sendLive(sessionId, 'rtc-hello', {})
    const tick = window.setInterval(recompute, TICK_MS)

    return () => {
      window.clearInterval(tick)
      offFeatures()
      offInterp()
      offPartials()
      offFinals()
    }
  }, [sessionId])

  return { captions, interpreterLanguage }
}
