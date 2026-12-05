import { corsHeaders, jsonResponse } from '../_shared/ai.ts'
import { getAdminClient, hashPresenterToken } from '../_shared/supabase.ts'

// Mints a short-lived Gemini Live token for gemini-4-live-translate, so the
// presenter app can stream microphone audio straight to Google and get
// translated audio back without ever holding the real key. The token is
// locked to the translation model and one target language; the app opens
// one session per language, as with the OpenAI interpreter.
const MODEL = Deno.env.get('GEMINI_TRANSLATE_MODEL') || 'gemini-4-live-translate'
// Google's language codes: Traditional Chinese is zh-Hant, never plain zh.
const LANGUAGES: Record<string, string> = {
  en: 'en', zh: 'zh-Hant', ja: 'ja', ko: 'ko', es: 'es', fr: 'fr', de: 'de',
}
// Long enough for a lesson; the app reconnects with the same token through
// session resumption when Google closes a connection.
const TOKEN_MINUTES = 120
// Google preset voices the presenter may pick. Without one, the model copies
// each speaker's own voice and pacing ("instant voice replication").
const PRESET_VOICES = new Set(['Kore', 'Puck', 'Charon', 'Aoede', 'Fenrir', 'Leda', 'Orus', 'Zephyr'])

export function translationSetup(targetLanguageCode: string, voiceName = '') {
  return {
    model: `models/${MODEL}`,
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    generationConfig: {
      responseModalities: ['AUDIO'],
      translationConfig: { targetLanguageCode, echoTargetLanguage: false },
      ...(voiceName ? { speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } } } : {}),
    },
  }
}

async function mintToken(apiKey: string, targetLanguageCode: string, voiceName: string) {
  const now = Date.now()
  const response = await fetch('https://generativelanguage.googleapis.com/v1beta/auth_tokens', {
    method: 'POST',
    headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      uses: 1,
      expireTime: new Date(now + TOKEN_MINUTES * 60_000).toISOString(),
      newSessionExpireTime: new Date(now + 2 * 60_000).toISOString(),
      bidiGenerateContentSetup: translationSetup(targetLanguageCode, voiceName),
    }),
    signal: AbortSignal.timeout(15_000),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`auth_tokens failed (${response.status}): ${text.slice(0, 400)}`)
  let data: Record<string, unknown> = {}
  try { data = JSON.parse(text) } catch { /* handled below */ }
  const token = typeof data?.name === 'string' ? data.name : ''
  if (!token) throw new Error(`auth_tokens returned no token: ${text.slice(0, 400)}`)
  return token
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return jsonResponse({ message: 'Method not allowed.' }, 405)

  try {
    const apiKey = Deno.env.get('GEMINI_API_KEY')
    if (!apiKey) return jsonResponse({ message: '口譯服務尚未設定，請先設定 GEMINI_API_KEY。' }, 503)

    const input = await req.json()
    const sessionId = typeof input.sessionId === 'string' ? input.sessionId : ''
    const presenterToken = typeof input.presenterToken === 'string' ? input.presenterToken : ''
    const language = typeof input.language === 'string' && LANGUAGES[input.language] ? input.language : ''
    if (!sessionId || !presenterToken || !language) return jsonResponse({ message: '缺少口譯所需資料。' }, 400)

    const supabase = getAdminClient()
    const tokenHash = await hashPresenterToken(presenterToken)
    const { data: keyRecord } = await supabase
      .from('presenter_session_keys')
      .select('session_id')
      .eq('session_id', sessionId)
      .eq('token_hash', tokenHash)
      .maybeSingle()
    if (!keyRecord) return jsonResponse({ message: '講者權限驗證失敗。' }, 403)

    const { data: session } = await supabase.from('sessions').select('id, status').eq('id', sessionId).single()
    if (!session || session.status !== 'active') return jsonResponse({ message: '場次已結束，無法開啟口譯。' }, 409)

    const targetLanguageCode = LANGUAGES[language]
    const voiceName = typeof input.voice === 'string' && PRESET_VOICES.has(input.voice) ? input.voice : ''
    const token = await mintToken(apiKey, targetLanguageCode, voiceName)
    return jsonResponse({ token, model: MODEL, language, targetLanguageCode, voice: voiceName || null, setup: translationSetup(targetLanguageCode, voiceName) })
  } catch (error) {
    console.error('gemini-translate-token failed', error instanceof Error ? error.message : error)
    return jsonResponse({ message: '無法建立口譯連線，請稍後再試。' }, 500)
  }
})
