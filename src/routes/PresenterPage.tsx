import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { PresenterControlPanel } from '../components/PresenterControlPanel'
import { TONE_PRESETS } from '../components/PresenterControlPanel'
import type { CaptionDisplay, CaptionSize, CaptionStyle } from '../components/PresenterControlPanel'
import type { MeterActivity } from '../components/MicMeter'
import { BuzzerOverlay } from '../components/BuzzerOverlay'
import { QRCodePanel } from '../components/QRCodePanel'
import { ExitTicketResult } from '../components/ExitTicketResult'
import { LotteryOverlay } from '../components/LotteryOverlay'
import { QuestionEditor } from '../components/QuestionEditor'
import type { CustomQuizSettings } from '../components/QuestionEditor'
import { QuestionHistory } from '../components/QuestionHistory'
import { QuestionResult } from '../components/QuestionResult'
import { CustomQuizResult } from '../components/CustomQuizResult'
import { SetupNotice } from '../components/SetupNotice'
import { TextDispatchModal } from '../components/TextDispatchModal'
import { finalizeLottery } from '../lib/lottery'
import { startCaptionRecorder } from '../lib/liveCaptions'
import type { CaptionStatus } from '../lib/liveCaptions'
import { listInputDevices, listOutputDevices, startInterpreter } from '../lib/liveInterpreter'
import type { InputDevice, InterpreterLanguage, InterpreterOutput, InterpreterProvider, InterpreterStatus, InterpreterVoice, OutputDevice } from '../lib/liveInterpreter'
import { announceFeatures, FEATURES_HEARTBEAT_MS } from '../lib/liveFeatures'
import { onLiveEvent } from '../lib/liveChannel'
import { getPresenterToken } from '../lib/presenterAuth'
import { endManagedSession } from '../lib/presenterSessions'
import { isBuzzerPending } from '../lib/buzzer'
import { buildJoinUrl } from '../lib/qrcode'
import { isSupabaseConfigured, requireSupabase } from '../lib/supabase'
import { sessionDb, subscribeSessionChanges } from '../lib/sessionDb'
import { useSessionPresence } from '../lib/useSessionPresence'
import type { AiSummary, Answer, AudioResponse, BuzzerSessionEvent, ExitTicket, LotterySessionEvent, Participant, PresenterQuizResults, Question, QuestionAnalysis, QuestionType, Session, SessionEvent } from '../types'
import { useParams } from 'react-router-dom'

async function edgeFunctionErrorMessage(error: unknown, fallback: string) {
  const context = (error as { context?: Response } | null)?.context
  if (context) {
    try {
      const payload = await context.clone().json() as { message?: unknown }
      if (typeof payload.message === 'string' && payload.message.trim()) return payload.message.trim()
    } catch {
      // Fall back to the SDK error message when the response is not JSON.
    }
  }
  return error instanceof Error && error.message ? error.message : fallback
}

export function PresenterPage() {
  const { sessionId = '' } = useParams()
  const [session, setSession] = useState<Session | null>(null)
  const [participants, setParticipants] = useState<Participant[]>([])
  const [questions, setQuestions] = useState<Question[]>([])
  const [answerCounts, setAnswerCounts] = useState<Record<string, number>>({})
  const [selectedQuestionId, setSelectedQuestionId] = useState<string | null>(null)
  const [question, setQuestion] = useState<Question | null>(null)
  const [answers, setAnswers] = useState<Answer[]>([])
  const [audioResponses, setAudioResponses] = useState<AudioResponse[]>([])
  const [exitTickets, setExitTickets] = useState<ExitTicket[]>([])
  const [analysis, setAnalysis] = useState<QuestionAnalysis | null>(null)
  const [quizResults, setQuizResults] = useState<PresenterQuizResults | null>(null)
  const [analysisBusy, setAnalysisBusy] = useState(false)
  const [analysisError, setAnalysisError] = useState('')
  const [endClassConfirmOpen, setEndClassConfirmOpen] = useState(false)
  const [closeConfirmOpen, setCloseConfirmOpen] = useState(false)
  const [closingSession, setClosingSession] = useState(false)
  const [controlsOpen, setControlsOpen] = useState(false)
  const [editorOpen, setEditorOpen] = useState(false)
  const [textDispatchOpen, setTextDispatchOpen] = useState(false)
  const [textDispatchError, setTextDispatchError] = useState('')
  const [lotteryEvent, setLotteryEvent] = useState<LotterySessionEvent | null>(null)
  const [buzzerEvent, setBuzzerEvent] = useState<BuzzerSessionEvent | null>(null)
  const [captureFile, setCaptureFile] = useState<File | null>(null)
  const [capturePreviewUrl, setCapturePreviewUrl] = useState<string | null>(null)
  const [captureSource, setCaptureSource] = useState<InterActCaptureSource | null>(null)
  const [selectionRect, setSelectionRect] = useState<{ x: number; y: number; width: number; height: number } | null>(null)
  const [selectionMode, setSelectionMode] = useState(false)
  const activeSelectionPointerId = useRef<number | null>(null)
  const selectionStartRef = useRef<{ x: number; y: number } | null>(null)
  const selectionRectRef = useRef<{ x: number; y: number; width: number; height: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [captionsOn, setCaptionsOn] = useState(false)
  // What the caption pipeline is doing right now, shown beside the toggle so
  // a teacher can tell "connecting" from "broken" from "your mic is muted".
  const [captionStatus, setCaptionStatus] = useState<CaptionStatus>({ state: 'off' })
  // The live interpreter: speech-to-speech translation played out of a chosen
  // output device on this machine (a SKAA transmitter feeding students'
  // headphones). Language and device are remembered between classes.
  const [interpreterOn, setInterpreterOn] = useState(false)
  const [interpreterStatus, setInterpreterStatus] = useState<InterpreterStatus>({ state: 'off' })
  const [interpreterLanguage, setInterpreterLanguage] = useState<InterpreterLanguage>(() => (localStorage.getItem('interact_interp_lang') === 'zh' ? 'zh' : 'en'))
  const [interpreterOutput, setInterpreterOutput] = useState<InterpreterOutput>(() => { const v = localStorage.getItem('interact_interp_mode'); return v === 'device' || v === 'both' ? v : 'phones' })
  const [interpreterOutputId, setInterpreterOutputId] = useState(() => localStorage.getItem('interact_interp_output') || '')
  const [interpreterOutputs, setInterpreterOutputs] = useState<OutputDevice[]>([])
  // The microphone both pipelines listen to. Remembered on this machine; a
  // change restarts whichever of captions and the interpreter is running.
  const [inputDeviceId, setInputDeviceId] = useState(() => localStorage.getItem('interact_mic_input') || '')
  const [inputDevices, setInputDevices] = useState<InputDevice[]>([])
  const [interpreterText, setInterpreterText] = useState('')
  // Whose voice the class hears, and in what manner. Remembered on this machine.
  const [interpreterVoice, setInterpreterVoice] = useState<InterpreterVoice>(() => (localStorage.getItem('interact_interp_voice') === 'steady' ? 'steady' : 'adaptive'))
  const [steadyVoice, setSteadyVoice] = useState(() => localStorage.getItem('interact_interp_steady_voice') || 'marin')
  // Which translation engine. OpenAI keeps pace with a teacher who talks
  // continuously; Gemini words things more carefully but speaks longer than
  // the speaker and falls further behind the longer the talk runs.
  const [interpreterEngine, setInterpreterEngine] = useState<InterpreterProvider>(() => (localStorage.getItem('interact_interp_engine') === 'gemini' ? 'gemini' : 'openai'))
  const [interpreterTone, setInterpreterTone] = useState(() => localStorage.getItem('interact_interp_tone') ?? TONE_PRESETS[0].text)
  // The tone is read when each sentence is spoken, so an edit takes effect on
  // the next sentence without restarting the interpreter.
  const interpreterToneRef = useRef(interpreterTone)
  interpreterToneRef.current = interpreterTone
  // The meters: microphone level and the pipeline's latest step.
  const [captionLevel, setCaptionLevel] = useState(0)
  const [captionActivity, setCaptionActivity] = useState<{ kind: MeterActivity; at: number } | null>(null)
  const [interpreterLevel, setInterpreterLevel] = useState(0)
  const [interpreterActivity, setInterpreterActivity] = useState<{ kind: MeterActivity; at: number } | null>(null)
  const [captionDisplay, setCaptionDisplay] = useState<CaptionDisplay>(() => {
    const stored = localStorage.getItem('interact_caption_display')
    return stored === 'zh' || stored === 'en' ? stored : 'both'
  })
  const [captionSize, setCaptionSize] = useState<CaptionSize>(() => {
    const stored = localStorage.getItem('interact_caption_size')
    return stored === 'sm' || stored === 'lg' ? stored : 'md'
  })
  const [captionStyle, setCaptionStyle] = useState<CaptionStyle>(() => {
    const stored = localStorage.getItem('interact_caption_style')
    return stored === 'light' || stored === 'plain' ? stored : 'dark'
  })
  const [captionVocabulary, setCaptionVocabulary] = useState(() => localStorage.getItem('interact_caption_vocab') || '')

  function changeCaptionDisplay(display: CaptionDisplay) {
    setCaptionDisplay(display)
    // The overlay window shares this origin and follows the choice through
    // its own localStorage listener.
    localStorage.setItem('interact_caption_display', display)
  }

  function changeCaptionSize(size: CaptionSize) {
    setCaptionSize(size)
    localStorage.setItem('interact_caption_size', size)
  }

  function changeCaptionStyle(style: CaptionStyle) {
    setCaptionStyle(style)
    localStorage.setItem('interact_caption_style', style)
  }

  function changeCaptionVocabulary(vocabulary: string) {
    setCaptionVocabulary(vocabulary)
    localStorage.setItem('interact_caption_vocab', vocabulary)
  }

  const refreshInterpreterOutputs = useCallback(() => {
    void listOutputDevices().then(setInterpreterOutputs).catch(() => setInterpreterOutputs([]))
    void listInputDevices().then(setInputDevices).catch(() => setInputDevices([]))
  }, [])
  function changeInputDevice(deviceId: string) {
    setInputDeviceId(deviceId)
    localStorage.setItem('interact_mic_input', deviceId)
  }
  useEffect(() => {
    refreshInterpreterOutputs()
    navigator.mediaDevices?.addEventListener?.('devicechange', refreshInterpreterOutputs)
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', refreshInterpreterOutputs)
  }, [refreshInterpreterOutputs])
  function changeInterpreterLanguage(language: InterpreterLanguage) {
    setInterpreterLanguage(language)
    localStorage.setItem('interact_interp_lang', language)
  }
  function changeInterpreterOutputMode(output: InterpreterOutput) {
    setInterpreterOutput(output)
    localStorage.setItem('interact_interp_mode', output)
  }
  function changeInterpreterOutput(deviceId: string) {
    setInterpreterOutputId(deviceId)
    localStorage.setItem('interact_interp_output', deviceId)
  }
  function changeInterpreterVoice(voice: InterpreterVoice) {
    setInterpreterVoice(voice)
    localStorage.setItem('interact_interp_voice', voice)
  }
  function changeInterpreterEngine(engine: InterpreterProvider) {
    setInterpreterEngine(engine)
    localStorage.setItem('interact_interp_engine', engine)
  }
  function changeSteadyVoice(voice: string) {
    setSteadyVoice(voice)
    localStorage.setItem('interact_interp_steady_voice', voice)
  }
  function changeInterpreterTone(tone: string) {
    setInterpreterTone(tone)
    localStorage.setItem('interact_interp_tone', tone)
  }

  useEffect(() => {
    if (!interpreterOn) return
    const presenterToken = getPresenterToken(sessionId)
    if (!presenterToken) {
      setInterpreterStatus({ state: 'error', message: '這個舊場次沒有講者權限，無法開啟口譯。' })
      setInterpreterOn(false)
      return
    }
    let cancelled = false
    let stop: (() => void) | null = null
    setInterpreterText('')
    const begin = async () => {
      try {
        const granted = await window.interactDesktop?.requestMicrophoneAccess?.() ?? true
        if (!granted) throw new Error('請在系統設定允許 InterAct 使用麥克風後再開啟口譯。')
        if (cancelled) return
        stop = await startInterpreter({
          sessionId,
          presenterToken,
          language: interpreterLanguage,
          output: interpreterOutput,
          outputDeviceId: interpreterOutputId,
          inputDeviceId,
          voice: interpreterVoice,
          provider: interpreterEngine,
          steadyVoice,
          get tone() { return interpreterToneRef.current },
          onStatus: setInterpreterStatus,
          onText: setInterpreterText,
          onLevel: setInterpreterLevel,
          onActivity: (kind) => setInterpreterActivity({ kind, at: Date.now() }),
        })
        // Device labels appear once the microphone has been granted.
        refreshInterpreterOutputs()
        if (cancelled) stop()
      } catch (error) {
        setInterpreterStatus({ state: 'error', message: error instanceof Error ? error.message : '無法開啟口譯。' })
        setInterpreterOn(false)
      }
    }
    void begin()
    return () => {
      cancelled = true
      stop?.()
      setInterpreterStatus((current) => (current.state === 'error' ? current : { state: 'off' }))
      setInterpreterLevel(0)
      setInterpreterActivity(null)
    }
    // Language, device and voice changes restart the interpreter on purpose; the tone does not.
  }, [interpreterOn, interpreterLanguage, interpreterOutput, interpreterOutputId, inputDeviceId, interpreterVoice, interpreterEngine, steadyVoice, refreshInterpreterOutputs, sessionId])

  useEffect(() => {
    if (!captionsOn) return
    const presenterToken = getPresenterToken(sessionId)
    if (!presenterToken) {
      setAnalysisError('這個舊場次沒有講者權限，無法開啟即時字幕。')
      setCaptionsOn(false)
      return
    }

    let cancelled = false
    let stopRecorder: (() => void) | null = null
    const begin = async () => {
      try {
        const granted = await window.interactDesktop?.requestMicrophoneAccess?.() ?? true
        if (!granted) throw new Error('請在系統設定允許 InterAct 使用麥克風後再開啟字幕。')
        if (cancelled) return
        stopRecorder = await startCaptionRecorder({
          sessionId,
          presenterToken,
          vocabulary: localStorage.getItem('interact_caption_vocab') || '',
          inputDeviceId,
          onError: (message) => setCaptionStatus({ state: 'error', message }),
          onStatus: setCaptionStatus,
          onLevel: setCaptionLevel,
          onActivity: (kind) => setCaptionActivity({ kind, at: Date.now() }),
        })
        // Microphone labels appear once the microphone has been granted.
        refreshInterpreterOutputs()
        if (cancelled) stopRecorder()
      } catch (error) {
        setCaptionStatus({ state: 'error', message: error instanceof Error ? error.message : '無法開啟即時字幕。' })
        setCaptionsOn(false)
      }
    }
    void begin()

    return () => {
      cancelled = true
      stopRecorder?.()
      setCaptionStatus((current) => (current.state === 'error' ? current : { state: 'off' }))
      setCaptionLevel(0)
      setCaptionActivity(null)
    }
    // A microphone change restarts captions on purpose.
  }, [captionsOn, inputDeviceId, refreshInterpreterOutputs, sessionId])

  // Tell listeners' phones whether captions are running, so their transcript
  // button appears only when there is something to read.
  const captionsLive = captionsOn && captionStatus.state !== 'error'
  useEffect(() => {
    if (!isSupabaseConfigured || !sessionId) return
    announceFeatures(sessionId, captionsLive)
    const offHello = onLiveEvent(sessionId, 'features-hello', () => announceFeatures(sessionId, captionsLive))
    const heartbeat = captionsLive ? window.setInterval(() => announceFeatures(sessionId, true), FEATURES_HEARTBEAT_MS) : 0
    return () => {
      offHello()
      window.clearInterval(heartbeat)
    }
  }, [captionsLive, sessionId])

  const fallbackJoinUrl = useMemo(
    () => buildJoinUrl(session?.code || sessionId),
    [session?.code, sessionId],
  )
  const [joinUrl, setJoinUrl] = useState(fallbackJoinUrl)
  const onlineParticipantIds = useSessionPresence(sessionId)
  const onlineParticipants = useMemo(
    () => participants.filter((participant) => onlineParticipantIds.includes(participant.id)),
    [onlineParticipantIds, participants],
  )

  const loadAll = useCallback(async () => {
    if (!isSupabaseConfigured || !sessionId) return

    const supabase = requireSupabase()
    const db = sessionDb(sessionId)
    const [{ data: sessionData }, { data: participantData }, { data: questionListData }, { data: answerQuestionData }, { data: exitTicketData }] = await Promise.all([
      db.from('sessions').select('*').eq('id', sessionId).single(),
      db.from('participants').select('*').eq('session_id', sessionId).order('joined_at'),
      db.from('questions').select('*').eq('session_id', sessionId).order('created_at'),
      db.from('answers').select('question_id').eq('session_id', sessionId),
      db.from('exit_tickets').select('*').eq('session_id', sessionId).order('submitted_at'),
    ])

    const nextSession = sessionData as Session | null
    const nextQuestions = (questionListData || []) as Question[]
    setSession(nextSession)
    setParticipants((participantData || []) as Participant[])
    setQuestions(nextQuestions)
    setExitTickets((exitTicketData || []) as ExitTicket[])
    setAnswerCounts(((answerQuestionData || []) as Array<{ question_id: string }>).reduce<Record<string, number>>((counts, answer) => {
      counts[answer.question_id] = (counts[answer.question_id] || 0) + 1
      return counts
    }, {}))

    const selectedStillExists = selectedQuestionId && nextQuestions.some((item) => item.id === selectedQuestionId)
    const targetQuestionId = selectedStillExists
      ? selectedQuestionId
      : nextSession?.current_question_id || nextQuestions.at(-1)?.id || null

    if (targetQuestionId) {
      const [{ data: questionData }, { data: answerData }, { data: summaryData }] = await Promise.all([
        db.from('questions').select('*').eq('id', targetQuestionId).single(),
        db.from('answers').select('*').eq('question_id', targetQuestionId).order('submitted_at'),
        db
          .from('ai_summaries')
          .select('*')
          .eq('question_id', targetQuestionId)
          .eq('type', 'question_analysis')
          .eq('status', 'success')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ])
      if (targetQuestionId !== selectedQuestionId) setSelectedQuestionId(targetQuestionId)
      setQuestion(questionData as Question | null)
      setAnswers((answerData || []) as Answer[])
      setAnalysis(((summaryData as AiSummary | null)?.output_json as QuestionAnalysis | undefined) || null)
      const loadedQuestion = questionData as Question | null
      if (loadedQuestion?.type === 'custom_quiz') {
        const presenterToken = getPresenterToken(sessionId)
        if (presenterToken) {
          const { data: quizData } = await supabase.functions.invoke('presenter-action', {
            body: { action: 'get_custom_quiz_results', sessionId, presenterToken, questionId: targetQuestionId },
          })
          setQuizResults((quizData as PresenterQuizResults | null) || null)
        }
        setAudioResponses([])
      } else if (loadedQuestion && ['pronunciation', 'oral_response'].includes(loadedQuestion.type) && loadedQuestion.status !== 'active') {
        setQuizResults(null)
        const presenterToken = getPresenterToken(sessionId)
        if (presenterToken) {
          const { data: recordingData } = await supabase.functions.invoke('presenter-action', {
            body: { action: 'get_recording_results', sessionId, presenterToken, questionId: targetQuestionId },
          })
          setAudioResponses((recordingData?.responses || []) as AudioResponse[])
        }
      } else {
        setQuizResults(null)
        setAudioResponses([])
      }
    } else {
      setQuestion(null)
      setAnswers([])
      setAudioResponses([])
      setQuizResults(null)
      setAnalysis(null)
    }
  }, [selectedQuestionId, sessionId])

  useEffect(() => {
    loadAll()
  }, [loadAll])

  useEffect(() => {
    if (session?.id && window.interactDesktop) {
      window.interactDesktop.enterPresenterMode(session.id)
    }
  }, [session?.id])

  useEffect(() => {
    if (!session) return
    const fallback = buildJoinUrl(session.code)
    setJoinUrl(session.short_join_url || fallback)
    if (session.short_join_url) return

    const presenterToken = getPresenterToken(session.id)
    if (!presenterToken) return
    let cancelled = false

    requireSupabase().functions.invoke('shorten-url', {
      body: { sessionId: session.id, presenterToken, url: fallback },
    }).then(({ data, error }) => {
      if (!cancelled && !error && typeof data?.shortUrl === 'string') {
        setJoinUrl(data.shortUrl)
      }
    })

    return () => {
      cancelled = true
    }
  }, [session])

  useEffect(() => {
    if (!window.interactDesktop || selectionMode) return
    window.interactDesktop.setPresenterExpanded(
      controlsOpen || editorOpen || textDispatchOpen || endClassConfirmOpen || closeConfirmOpen,
      false,
      editorOpen,
    )
  }, [closeConfirmOpen, controlsOpen, editorOpen, endClassConfirmOpen, selectionMode, textDispatchOpen])

  useEffect(() => {
    if (!isSupabaseConfigured || !sessionId) return
    return subscribeSessionChanges(sessionId, (change) => {
      if (change.table === 'session_events') {
        const event = change.record as SessionEvent | undefined
        if (!event) return
        if (event.event_type === 'buzzer') {
          setBuzzerEvent(event)
          setLotteryEvent(null)
        } else if (event.event_type === 'lottery') {
          setLotteryEvent(event)
          setBuzzerEvent(null)
        }
        return
      }
      if (['*', 'sessions', 'participants', 'questions', 'answers', 'screenshots', 'exit_tickets'].includes(change.table)) void loadAll()
    })
  }, [loadAll, sessionId])

  useEffect(() => {
    if (!lotteryEvent || lotteryEvent.payload.finalized !== false) return
    const timer = window.setTimeout(() => {
      void finalizeLottery(sessionId, lotteryEvent.id, lotteryEvent.payload.winner_id)
        .then(setLotteryEvent)
        .catch((error) => setAnalysisError(error instanceof Error ? error.message : '抽籤停止失敗。'))
    }, lotteryEvent.payload.duration_ms)
    return () => window.clearTimeout(timer)
  }, [lotteryEvent, sessionId])

  async function updateSession(values: Partial<Session>) {
    if (!session) return
    const presenterToken = getPresenterToken(session.id)
    if (!presenterToken) {
      setAnalysisError('找不到講者權限，請重新加入場次。')
      return
    }
    setBusy(true)
    try {
      const { data, error } = await requireSupabase().functions.invoke('presenter-action', {
        body: {
          action: 'update_session',
          sessionId: session.id,
          presenterToken,
          danmakuEnabled: values.danmaku_enabled,
          anonymousEnabled: values.anonymous_enabled,
        },
      })
      if (error) throw error
      if (!data?.session) throw new Error(data?.message || '場次設定更新失敗。')
      setSession(data.session as Session)
    } catch (error) {
      setAnalysisError(error instanceof Error ? error.message : '場次設定更新失敗。')
    } finally {
      setBusy(false)
    }
  }

  async function uploadQuestionScreenshot(file: File, type: QuestionType, options: string[], allowMultiple: boolean, promptText: string, quizSettings?: CustomQuizSettings) {
    const presenterToken = getPresenterToken(sessionId)
    if (!presenterToken) throw new Error('找不到講者權限，請重新加入場次。')
    setBusy(true)
    try {
      const supabase = requireSupabase()
      const { data: prepared, error: prepareError } = await supabase.functions.invoke('presenter-action', {
        body: {
          action: 'prepare_screenshot_upload',
          sessionId,
          presenterToken,
          fileName: file.name,
        },
      })
      if (prepareError) throw new Error(await edgeFunctionErrorMessage(prepareError, '無法準備截圖上傳。'))
      if (!prepared?.screenshotId || !prepared?.storagePath || !prepared?.uploadToken) {
        throw new Error(prepared?.message || '無法準備截圖上傳。')
      }

      const { error: uploadError } = await supabase.storage
        .from('interact-screenshots')
        .uploadToSignedUrl(prepared.storagePath, prepared.uploadToken, file, {
          contentType: file.type || 'image/png',
          upsert: false,
        })
      if (uploadError) throw uploadError

      const { data, error } = await supabase.functions.invoke('presenter-action', {
        body: type === 'custom_quiz' ? {
          action: 'create_custom_quiz',
          sessionId,
          presenterToken,
          screenshotId: prepared.screenshotId,
          storagePath: prepared.storagePath,
          direction: quizSettings?.direction || promptText,
          requestedCount: quizSettings?.requestedCount ?? null,
          requestedType: quizSettings?.requestedType || 'random',
        } : {
          action: 'create_question',
          sessionId,
          presenterToken,
          screenshotId: prepared.screenshotId,
          storagePath: prepared.storagePath,
          questionType: type,
          options,
          allowMultiple,
          promptText,
        },
      })
      if (error) throw new Error(await edgeFunctionErrorMessage(error, '截圖派題失敗。'))
      if (!data?.question) throw new Error(data?.message || '建立題目失敗。')
      setSelectedQuestionId(data.question.id)
    } finally {
      setBusy(false)
    }
  }

  function dataUrlToFile(dataUrl: string, filename: string) {
    const [meta, base64] = dataUrl.split(',')
    const mime = meta.match(/data:(.*);base64/)?.[1] || 'image/png'
    const binary = atob(base64)
    const bytes = new Uint8Array(binary.length)

    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index)
    }

    return new File([bytes], filename, { type: mime })
  }

  async function captureWindowsScreen() {
    if (!window.interactDesktop) return

    setControlsOpen(false)
    setCapturePreviewUrl(null)
    setCaptureFile(null)
    setAnalysisError('')
    setSelectionRect(null)
    selectionStartRef.current = null
    selectionRectRef.current = null
    activeSelectionPointerId.current = null
    setSelectionMode(true)
    try {
      const source = await window.interactDesktop.startCaptureSelection()
      setCaptureSource(source)
    } catch {
      setSelectionMode(false)
      await window.interactDesktop.finishCaptureSelection(false)
    }
  }

  async function cropCapture(rect: { x: number; y: number; width: number; height: number }) {
    if (!captureSource) return

    const image = new Image()
    image.src = captureSource.thumbnailDataUrl
    await image.decode()

    const scaleX = image.naturalWidth / window.innerWidth
    const scaleY = image.naturalHeight / window.innerHeight
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(rect.width * scaleX))
    canvas.height = Math.max(1, Math.round(rect.height * scaleY))

    const context = canvas.getContext('2d')
    if (!context) return

    context.drawImage(
      image,
      Math.round(rect.x * scaleX),
      Math.round(rect.y * scaleY),
      canvas.width,
      canvas.height,
      0,
      0,
      canvas.width,
      canvas.height,
    )

    const dataUrl = canvas.toDataURL('image/png')
    const file = dataUrlToFile(dataUrl, `windows-selection-${Date.now()}.png`)
    setCaptureFile(file)
    setCapturePreviewUrl(dataUrl)
    setSelectionMode(false)
    setCaptureSource(null)
    setSelectionRect(null)
    selectionStartRef.current = null
    selectionRectRef.current = null
    activeSelectionPointerId.current = null
    setEditorOpen(true)
    await window.interactDesktop?.finishCaptureSelection(true)
  }

  function selectionRectangle(start: { x: number; y: number }, x: number, y: number) {
    return {
      x: Math.min(start.x, x),
      y: Math.min(start.y, y),
      width: Math.abs(x - start.x),
      height: Math.abs(y - start.y),
    }
  }

  function beginSelection(event: ReactPointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || activeSelectionPointerId.current !== null) return
    if (event.pointerType === 'mouse' && event.button !== 0) return

    event.preventDefault()
    activeSelectionPointerId.current = event.pointerId
    selectionStartRef.current = { x: event.clientX, y: event.clientY }
    const rect = { x: event.clientX, y: event.clientY, width: 0, height: 0 }
    selectionRectRef.current = rect
    setSelectionRect(rect)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function updateSelection(event: ReactPointerEvent<HTMLDivElement>) {
    const start = selectionStartRef.current
    if (activeSelectionPointerId.current !== event.pointerId || !start) return

    event.preventDefault()
    const rect = selectionRectangle(start, event.clientX, event.clientY)
    selectionRectRef.current = rect
    setSelectionRect(rect)
  }

  function cancelSelection() {
    activeSelectionPointerId.current = null
    selectionStartRef.current = null
    selectionRectRef.current = null
    setSelectionMode(false)
    setCaptureSource(null)
    setSelectionRect(null)
    window.interactDesktop?.finishCaptureSelection(false)
  }

  function finishSelection(event: ReactPointerEvent<HTMLDivElement>) {
    const start = selectionStartRef.current
    if (activeSelectionPointerId.current !== event.pointerId || !start) return

    event.preventDefault()
    const rect = selectionRectangle(start, event.clientX, event.clientY)
    activeSelectionPointerId.current = null
    selectionStartRef.current = null
    selectionRectRef.current = rect
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }

    if (rect.width < 16 || rect.height < 16) {
      cancelSelection()
      return
    }

    setSelectionRect(rect)
    cropCapture(rect)
  }

  async function createScreenshotQuestion(type: QuestionType, options: string[], allowMultiple: boolean, promptText: string, quizSettings?: CustomQuizSettings) {
    if (!captureFile) return

    setAnalysisError('')
    setEditorOpen(false)
    try {
      await uploadQuestionScreenshot(captureFile, type, options, allowMultiple, promptText, quizSettings)
      setCaptureFile(null)
      setCapturePreviewUrl(null)
    } catch (error) {
      setAnalysisError(`截圖派題失敗：${error instanceof Error ? error.message : '請稍後再試。'}`)
      setEditorOpen(true)
    }
  }

  function cancelQuestionEditor() {
    setEditorOpen(false)
    setCaptureFile(null)
    setCapturePreviewUrl(null)
  }

  async function stopQuestion() {
    if (!session?.current_question_id) return
    const presenterToken = getPresenterToken(sessionId)
    if (!presenterToken) throw new Error('找不到講者權限，請重新加入場次。')
    const { data, error } = await requireSupabase().functions.invoke('presenter-action', {
      body: {
        action: 'stop_question',
        sessionId,
        presenterToken,
        questionId: session.current_question_id,
      },
    })
    if (error) throw error
    if (!data?.question) throw new Error(data?.message || '停止作答失敗。')
  }

  async function setCorrectAnswer(answer: string) {
    if (!question || question.status === 'active') return
    const presenterToken = getPresenterToken(sessionId)
    if (!presenterToken) throw new Error('找不到講者權限，請重新加入場次。')
    const currentCorrectAnswers = question.correct_answers || []
    const correctAnswers = question.allow_multiple
      ? currentCorrectAnswers.includes(answer)
        ? currentCorrectAnswers.filter((option: string) => option !== answer)
        : [...currentCorrectAnswers, answer]
      : [answer]

    const { data, error } = await requireSupabase().functions.invoke('presenter-action', {
      body: {
        action: 'grade_question',
        sessionId,
        presenterToken,
        questionId: question.id,
        correctAnswers,
      },
    })
    if (error) throw error
    if (!Array.isArray(data?.correctAnswers)) throw new Error(data?.message || '答案設定失敗。')
    setQuestion({
      ...question,
      correct_answer: question.allow_multiple ? null : data.correctAnswers[0] || null,
      correct_answers: data.correctAnswers,
    })
  }

  async function analyzeQuestion() {
    if (!question) return
    const presenterToken = getPresenterToken(sessionId)
    if (!presenterToken) {
      setAnalysisError('這個舊場次沒有講者 AI 權限，請建立新場次後再試。')
      return
    }

    setAnalysisBusy(true)
    setAnalysisError('')
    try {
      const { data, error } = await requireSupabase().functions.invoke('analyze-question', {
        body: { sessionId, questionId: question.id, presenterToken },
      })
      if (error) {
        const response = (error as Error & { context?: Response }).context
        let responseMessage = ''
        if (response) {
          try {
            const payload = await response.clone().json() as { message?: unknown }
            if (typeof payload.message === 'string') responseMessage = payload.message.trim()
          } catch {
            // Use the SDK message when the response is not JSON.
          }
        }
        if (responseMessage) throw new Error(responseMessage)
        throw error
      }
      if (!data?.analysis) throw new Error(data?.message || 'AI 沒有回傳分析結果。')
      setAnalysis(data.analysis as QuestionAnalysis)
    } catch (error) {
      setAnalysisError(error instanceof Error ? error.message : 'AI 分析失敗。')
    } finally {
      setAnalysisBusy(false)
    }
  }

  async function updateCustomQuizAnswer(itemId: string, acceptedAnswers: string[]) {
    if (!question || question.type !== 'custom_quiz') return
    const presenterToken = getPresenterToken(sessionId)
    if (!presenterToken) throw new Error('這個舊場次沒有講者修改答案的權限。')
    const { data, error } = await requireSupabase().functions.invoke('presenter-action', {
      body: {
        action: 'update_custom_quiz_key',
        sessionId,
        presenterToken,
        questionId: question.id,
        itemId,
        acceptedAnswers,
      },
    })
    if (error) throw new Error(await edgeFunctionErrorMessage(error, '正確答案更新失敗。'))
    if (!data?.success) throw new Error(data?.message || '正確答案更新失敗。')
    await loadAll()
  }

  async function generateExitTicket() {
    if (session?.exit_ticket_prompt) return
    const presenterToken = getPresenterToken(sessionId)
    if (!presenterToken) {
      setAnalysisError('這個舊場次沒有講者 AI 權限，請建立新場次後再試。')
      return
    }

    setBusy(true)
    setAnalysisError('')
    try {
      const { data, error } = await requireSupabase().functions.invoke('generate-exit-ticket', {
        body: { sessionId, presenterToken },
      })
      if (error) throw error
      if (!data?.prompt) throw new Error(data?.message || 'AI 沒有產生 Exit Ticket。')
      await loadAll()
    } catch (error) {
      setAnalysisError(error instanceof Error ? error.message : 'Exit Ticket 產生失敗。')
    } finally {
      setBusy(false)
    }
  }

  async function openWordCloud() {
    if (window.interactDesktop) {
      await window.interactDesktop.openWordCloud(sessionId)
      return
    }
    const cloudUrl = `${window.location.origin}${window.location.pathname}#/word-cloud/${sessionId}`
    window.open(cloudUrl, `interact-word-cloud-${sessionId}`, 'popup,width=1100,height=720')
  }

  async function drawLottery() {
    await runLottery(onlineParticipants.map((participant) => participant.id), '目前沒有在線學生。')
  }

  async function startBuzzer() {
    if (!onlineParticipants.length) {
      setAnalysisError('目前沒有在線學生。')
      return
    }
    const presenterToken = getPresenterToken(sessionId)
    if (!presenterToken) {
      setAnalysisError('這個舊場次沒有講者操作權限，請建立新場次後再試。')
      return
    }

    setBusy(true)
    setAnalysisError('')
    try {
      const { data, error } = await requireSupabase().functions.invoke('presenter-action', {
        body: {
          action: 'start_buzzer',
          sessionId,
          presenterToken,
          candidateIds: onlineParticipants.map((participant) => participant.id),
        },
      })
      if (error) throw error
      if (!data?.event) throw new Error(data?.message || '搶答沒有成功開始。')
      const nextEvent = data.event as BuzzerSessionEvent
      setLotteryEvent(null)
      setBuzzerEvent(nextEvent)
      await window.interactDesktop?.showLottery(nextEvent)
    } catch (error) {
      setAnalysisError(error instanceof Error ? error.message : '搶答啟動失敗。')
    } finally {
      setBusy(false)
    }
  }

  async function activateBuzzer(eventId: string) {
    const presenterToken = getPresenterToken(sessionId)
    if (!presenterToken) throw new Error('找不到講者操作權限。')

    const { data, error } = await requireSupabase().functions.invoke('presenter-action', {
      body: { action: 'activate_buzzer', sessionId, presenterToken, eventId },
    })
    if (error) throw error
    if (!data?.event) throw new Error(data?.message || '搶答沒有成功開始。')
    const nextEvent = data.event as BuzzerSessionEvent
    setBuzzerEvent(nextEvent)
    await window.interactDesktop?.showLottery(nextEvent)
  }

  async function drawUnanswered(questionId: string) {
    if (!onlineParticipants.length) {
      setAnalysisError('目前沒有在線學生。')
      return
    }

    setBusy(true)
    setAnalysisError('')
    try {
      const { data, error } = await sessionDb(sessionId)
        .from('answers')
        .select('participant_id')
        .eq('session_id', sessionId)
        .eq('question_id', questionId)
      if (error) throw error

      const answeredParticipantIds = new Set(((data || []) as Array<{ participant_id: string }>).map((answer) => answer.participant_id))
      const unansweredIds = onlineParticipants
        .filter((participant) => !answeredParticipantIds.has(participant.id))
        .map((participant) => participant.id)

      if (!unansweredIds.length) {
        setAnalysisError('目前在線學生皆已作答此題。')
        return
      }
      await invokeLottery(unansweredIds)
    } catch (error) {
      setAnalysisError(error instanceof Error ? error.message : '未作答學生抽選失敗。')
    } finally {
      setBusy(false)
    }
  }

  async function runLottery(candidateIds: string[], emptyMessage: string) {
    if (!candidateIds.length) {
      setAnalysisError(emptyMessage)
      return
    }

    setBusy(true)
    setAnalysisError('')
    try {
      await invokeLottery(candidateIds)
    } catch (error) {
      setAnalysisError(error instanceof Error ? error.message : '抽籤失敗。')
    } finally {
      setBusy(false)
    }
  }

  async function invokeLottery(candidateIds: string[]) {
    const presenterToken = getPresenterToken(sessionId)
    if (!presenterToken) {
      throw new Error('這個舊場次沒有講者操作權限，請建立新場次後再試。')
    }

    const { data, error } = await requireSupabase().functions.invoke('presenter-action', {
      body: { action: 'draw_lottery', sessionId, presenterToken, candidateIds },
    })
    if (error) throw error
    if (!data?.event) throw new Error(data?.message || '抽籤沒有回傳結果。')
    const nextEvent = data.event as LotterySessionEvent
    setLotteryEvent(nextEvent)
    await window.interactDesktop?.showLottery(nextEvent)
  }

  async function selectLotteryCandidate(winnerId: string) {
    if (!lotteryEvent) return
    try {
      setLotteryEvent(await finalizeLottery(sessionId, lotteryEvent.id, winnerId))
    } catch (error) {
      setAnalysisError(error instanceof Error ? error.message : '抽籤停止失敗。')
      throw error
    }
  }

  async function sendSharedContent(body: string, url: string) {
    const presenterToken = getPresenterToken(sessionId)
    if (!presenterToken) {
      setTextDispatchError('這個舊場次沒有講者操作權限，請建立新場次後再試。')
      return
    }

    setBusy(true)
    setTextDispatchError('')
    try {
      const { data, error } = await requireSupabase().functions.invoke('presenter-action', {
        body: { action: 'share_content', sessionId, presenterToken, body, url },
      })
      if (error) throw error
      if (!data?.content) throw new Error(data?.message || '文字派送失敗。')
      setTextDispatchOpen(false)
    } catch (error) {
      setTextDispatchError(error instanceof Error ? error.message : '文字派送失敗。')
    } finally {
      setBusy(false)
    }
  }

  async function endClass() {
    const presenterToken = getPresenterToken(sessionId)
    if (!presenterToken) {
      setAnalysisError('這個舊場次沒有講者 AI 權限，請建立新場次後再試。')
      return
    }

    setBusy(true)
    try {
      if (window.interactDesktop) {
        await window.interactDesktop.openSessionReport(sessionId, true)
      } else {
        window.location.hash = `/session-report/${sessionId}?generate=1`
      }
    } catch (error) {
      setAnalysisError(error instanceof Error ? error.message : '無法開啟課堂報告。')
      setBusy(false)
    }
  }

  async function confirmEndClass() {
    await endClass()
    setEndClassConfirmOpen(false)
  }

  async function closeSessionAndApp() {
    const presenterToken = getPresenterToken(sessionId)
    if (!presenterToken) {
      setCloseConfirmOpen(false)
      setAnalysisError('找不到這個場次的講者權限，無法安全結束課程。')
      return
    }

    setClosingSession(true)
    setAnalysisError('')
    try {
      await endManagedSession(sessionId, presenterToken)
      await window.interactDesktop?.close()
    } catch (error) {
      setCloseConfirmOpen(false)
      setAnalysisError(error instanceof Error ? error.message : '無法結束課程，程式尚未關閉。')
      setClosingSession(false)
    }
  }

  async function suspendSessionAndCloseApp() {
    setClosingSession(true)
    setAnalysisError('')
    try {
      await window.interactDesktop?.close()
    } catch (error) {
      setCloseConfirmOpen(false)
      setAnalysisError(error instanceof Error ? error.message : '暫時中止失敗，程式尚未關閉。')
      setClosingSession(false)
    }
  }

  function selectQuestion(questionId: string) {
    setAnalysisError('')
    setSelectedQuestionId(questionId)
  }

  if (!session) {
    return (
      <main className="center-page">
        <SetupNotice />
        <p className="muted">載入講者頁...</p>
      </main>
    )
  }

  return (
    <main className={`presenter-page${controlsOpen ? ' controls-open' : ''}${selectionMode ? ' selecting-capture' : ''}`}>
      {!selectionMode && (
        <aside className="qr-floating">
          <QRCodePanel
            joinUrl={joinUrl}
            onClose={window.interactDesktop ? () => setCloseConfirmOpen(true) : undefined}
            onMinimize={window.interactDesktop ? () => window.interactDesktop?.minimize() : undefined}
            controlsOpen={controlsOpen}
            liveLabels={[captionsOn ? '字幕' : '', interpreterOn ? '口譯' : ''].filter(Boolean)}
            onToggleControls={() => setControlsOpen((current) => !current)}
            qrInteractionProps={{
              onDoubleClick: (event) => {
                event.preventDefault()
                event.stopPropagation()
                setControlsOpen((current) => !current)
              },
            }}
          />
        </aside>
      )}
      {controlsOpen && (
        <aside className="presenter-controls-overlay" onDoubleClick={(event) => event.stopPropagation()}>
        <PresenterControlPanel
          busy={busy}
          buzzerActive={isBuzzerPending(buzzerEvent)}
          onlineCount={onlineParticipants.length}
          session={session}
          onDrawLottery={drawLottery}
          onStartBuzzer={startBuzzer}
          onStopQuestion={stopQuestion}
          captionsEnabled={captionsOn}
          captionStatus={captionStatus}
          interpreterEnabled={interpreterOn}
          interpreterStatus={interpreterStatus}
          inputDeviceId={inputDeviceId}
          inputDevices={inputDevices}
          onChangeInputDevice={changeInputDevice}
          onRefreshInputDevices={refreshInterpreterOutputs}
          interpreterVoice={interpreterVoice}
          onChangeInterpreterVoice={changeInterpreterVoice}
          interpreterEngine={interpreterEngine}
          onChangeInterpreterEngine={changeInterpreterEngine}
          steadyVoice={steadyVoice}
          onChangeSteadyVoice={changeSteadyVoice}
          interpreterTone={interpreterTone}
          onChangeInterpreterTone={changeInterpreterTone}
          captionLevel={captionLevel}
          captionActivity={captionActivity}
          interpreterLevel={interpreterLevel}
          interpreterActivity={interpreterActivity}
          interpreterLanguage={interpreterLanguage}
          onChangeInterpreterLanguage={changeInterpreterLanguage}
          interpreterOutput={interpreterOutput}
          onChangeInterpreterOutputMode={changeInterpreterOutputMode}
          interpreterOutputId={interpreterOutputId}
          interpreterOutputs={interpreterOutputs}
          onChangeInterpreterOutput={changeInterpreterOutput}
          onRefreshInterpreterOutputs={refreshInterpreterOutputs}
          interpreterText={interpreterText}
          onToggleInterpreter={() => setInterpreterOn((current) => !current)}
          captionDisplay={captionDisplay}
          onChangeCaptionDisplay={changeCaptionDisplay}
          captionSize={captionSize}
          onChangeCaptionSize={changeCaptionSize}
          captionStyle={captionStyle}
          onChangeCaptionStyle={changeCaptionStyle}
          captionVocabulary={captionVocabulary}
          onChangeCaptionVocabulary={changeCaptionVocabulary}
          onToggleAnonymous={() => updateSession({ anonymous_enabled: !session.anonymous_enabled })}
          onToggleCaptions={() => setCaptionsOn((current) => !current)}
          onToggleDanmaku={() => updateSession({ danmaku_enabled: !session.danmaku_enabled })}
          onCaptureScreen={window.interactDesktop ? captureWindowsScreen : undefined}
          onGenerateExitTicket={generateExitTicket}
          onEndClass={() => setEndClassConfirmOpen(true)}
          onOpenTextDispatch={() => {
            setTextDispatchError('')
            setTextDispatchOpen(true)
          }}
          onOpenWordCloud={openWordCloud}
        />
        <QuestionHistory
          activeQuestionId={session.current_question_id}
          answerCounts={answerCounts}
          questions={questions}
          selectedQuestionId={selectedQuestionId}
          onSelect={selectQuestion}
        />
        {question?.type === 'custom_quiz' ? (
          <CustomQuizResult
            anonymousEnabled={session.anonymous_enabled}
            onlineCount={onlineParticipants.length}
            question={question}
            results={quizResults}
            onUpdateAnswer={updateCustomQuizAnswer}
          />
        ) : <QuestionResult
          anonymousEnabled={session.anonymous_enabled}
          analysis={analysis}
          analysisBusy={analysisBusy}
          analysisError={analysisError}
          answers={answers}
          audioResponses={audioResponses}
          busy={busy}
          isCurrentQuestion={question?.id === session.current_question_id}
          onlineCount={onlineParticipants.length}
          question={question}
          onAnalyze={analyzeQuestion}
          onDrawUnanswered={drawUnanswered}
          onSetCorrectAnswer={setCorrectAnswer}
        />}
        {session.exit_ticket_prompt && session.exit_ticket_category && (
          <ExitTicketResult
            anonymousEnabled={session.anonymous_enabled}
            category={session.exit_ticket_category}
            onlineCount={onlineParticipants.length}
            prompt={session.exit_ticket_prompt}
            tickets={exitTickets}
          />
        )}
      </aside>
      )}
      {selectionMode && (
        <div
          className="capture-selection-layer"
          onLostPointerCapture={(event) => {
            if (activeSelectionPointerId.current === event.pointerId) cancelSelection()
          }}
          onPointerCancel={(event) => {
            if (activeSelectionPointerId.current === event.pointerId) cancelSelection()
          }}
          onPointerDown={beginSelection}
          onPointerMove={updateSelection}
          onPointerUp={finishSelection}
        >
          <p className="capture-selection-hint">拖曳框選要派送的畫面區域</p>
          {selectionRect && (
            <div
              className="capture-selection-box"
              style={{
                left: selectionRect.x,
                top: selectionRect.y,
                width: selectionRect.width,
                height: selectionRect.height,
              }}
            />
          )}
        </div>
      )}
      <QuestionEditor
        error={analysisError}
        open={editorOpen}
        previewUrl={capturePreviewUrl}
        onCancel={cancelQuestionEditor}
        onCreate={createScreenshotQuestion}
      />
      <TextDispatchModal
        busy={busy}
        error={textDispatchError}
        open={textDispatchOpen}
        onCancel={() => setTextDispatchOpen(false)}
        onSend={sendSharedContent}
      />
      <ConfirmDialog
        busy={busy}
        confirmLabel="下課並產生報告"
        description={`「${session.title}」會停止互動，學員將看到課程已結束；課堂資料、派送內容與分析都會保留。`}
        open={endClassConfirmOpen}
        title="確定要下課並產生報告？"
        onCancel={() => {
          if (!busy) setEndClassConfirmOpen(false)
        }}
        onConfirm={confirmEndClass}
      />
      <ConfirmDialog
        busy={closingSession}
        confirmLabel="結束課程並離開"
        description={`暫時中止只會關閉講師程式，場次與資料保持原狀，可從「管理場次」重新加入。選擇結束課程後，學員會看到課程已結束，資料保留但不產生 AI 課程總結。`}
        open={closeConfirmOpen}
        secondaryLabel="暫時中止"
        title={`要如何離開「${session.title}」？`}
        onCancel={() => {
          if (!closingSession) setCloseConfirmOpen(false)
        }}
        onConfirm={closeSessionAndApp}
        onSecondary={suspendSessionAndCloseApp}
      />
      {!window.interactDesktop && <LotteryOverlay event={lotteryEvent} onSelect={selectLotteryCandidate} />}
      {!window.interactDesktop && (
        <BuzzerOverlay
          event={buzzerEvent}
          onStart={buzzerEvent ? () => activateBuzzer(buzzerEvent.id) : undefined}
        />
      )}
    </main>
  )
}
