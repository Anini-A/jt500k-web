'use client'

import { useEffect, useRef, useState } from 'react'
import { plain } from './types'

const SPEAK_THRESHOLD = 0.035      // RMS level that counts as "you're talking"
const SILENCE_HANG_MS = 1200       // stop the segment after this much quiet following speech
const NO_SPEECH_TIMEOUT_MS = 6000  // give up a segment if nothing is heard at all
const MAX_TOTAL_SILENCE_MS = 30000 // after this much total silence, idle to "tap to speak"

export function useVoiceSession({
  sendRef,
  onClose,
  setBusy,
  setInput,
}: {
  sendRef: React.MutableRefObject<(text: string) => void>
  onClose: () => void
  setBusy: (b: boolean) => void
  setInput: (s: string) => void
}) {
  const [listening, setListening] = useState(false)   // mic actively capturing
  const [speaking, setSpeaking] = useState(false)     // TTS is reading a reply
  const [voiceMode, setVoiceMode] = useState(false)   // hands-free conversation on
  const [micOK, setMicOK] = useState(false)
  const [voiceError, setVoiceError] = useState('')    // visible mic/permission error
  const [liveText, setLiveText] = useState('')

  const voiceModeRef = useRef(false)
  const iosRef = useRef(false) // iOS can't auto-restart the mic → tap-to-talk instead of a loop
  const beginSegmentRef = useRef<() => void>(() => {})
  const voiceRef = useRef<SpeechSynthesisVoice | null>(null)
  // ── unified voice engine (identical on desktop, Android, iOS) ──
  // one mic stream kept open for the whole conversation; each "turn" is a
  // MediaRecorder segment that auto-stops on silence, transcribed via Gemini.
  const mediaRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<BlobPart[]>([])
  const streamRef = useRef<MediaStream | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const levelRef = useRef(0) // live mic level (0..1) for the waveform
  const dataArrRef = useRef<Uint8Array | null>(null)
  const rafRef = useRef<number | null>(null)
  const noSpeechTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const silenceHangTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const speechDetectedRef = useRef(false) // has THIS segment heard actual speech yet
  const silentAccumRef = useRef(0)        // ms of consecutive no-speech segments this session
  // live captions (SpeechRecognition, best-effort): shows your words AS you speak and,
  // when it produces a solid transcript, is used directly (faster than uploading audio)
  const recogRef = useRef<any>(null)
  const liveTextRef = useRef('')
  const lastHeardRef = useRef('') // your last question — stays on screen while Thinking
  const voiceBgRef = useRef<HTMLDivElement | null>(null) // reactive dotted background (mic level → CSS var)
  const audioElRef = useRef<HTMLAudioElement | null>(null) // plays the natural (Gemini) voice
  const speakSeqRef = useRef(0) // invalidates an in-flight speech chain when stopped/superseded
  const playCtxRef = useRef<AudioContext | null>(null) // separate context for streamed TTS playback
  const playCursorRef = useRef(0) // scheduling cursor so streamed PCM chunks play gaplessly
  const liveWsRef = useRef<WebSocket | null>(null) // active Gemini Live socket (streamed voice)

  // pick the most natural-sounding English voice available
  useEffect(() => {
    const synth = window.speechSynthesis
    if (!synth) return
    const pick = () => {
      const vs = synth.getVoices() || []
      const en = vs.filter((v) => /^en/i.test(v.lang))
      const pref = ['Google UK English Female', 'Google US English', 'Samantha', 'Ava', 'Serena', 'Karen', 'Moira', 'Microsoft Aria', 'Microsoft Jenny', 'Microsoft Michelle']
      voiceRef.current =
        pref.map((n) => en.find((v) => v.name.includes(n))).find(Boolean) ||
        en.find((v) => /natural|neural|enhanced|premium/i.test(v.name)) ||
        en.find((v) => v.localService) || en[0] || vs[0] || null
    }
    pick()
    synth.onvoiceschanged = pick
    return () => { synth.onvoiceschanged = null }
  }, [])

  useEffect(() => { voiceModeRef.current = voiceMode }, [voiceMode])
  useEffect(() => {
    const ua = navigator.userAgent
    iosRef.current = /iP(hone|ad|od)/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  }, [])
  useEffect(() => {
    setMicOK(typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia)
  }, [])

  // release the mic / sockets / audio contexts if the widget unmounts mid-conversation
  useEffect(() => () => {
    try {
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
      if (noSpeechTimerRef.current) clearTimeout(noSpeechTimerRef.current)
      if (silenceHangTimerRef.current) clearTimeout(silenceHangTimerRef.current)
      if (liveWsRef.current) { liveWsRef.current.onclose = null; liveWsRef.current.close(); liveWsRef.current = null }
      if (audioElRef.current) { audioElRef.current.onended = null; audioElRef.current.pause(); audioElRef.current = null }
      playCtxRef.current?.close()
      recogRef.current?.stop?.()
      mediaRef.current?.stop()
      streamRef.current?.getTracks().forEach((t) => t.stop())
      audioCtxRef.current?.close()
      window.speechSynthesis?.cancel()
    } catch { /* ignore */ }
  }, [])

  const stopSpeaking = () => {
    speakSeqRef.current++ // cancels any in-flight streamed-chunk chain
    try { window.speechSynthesis?.cancel() } catch { /* ignore */ }
    try { if (audioElRef.current) { audioElRef.current.onended = null; audioElRef.current.pause() } } catch { /* ignore */ }
    try { if (liveWsRef.current) { liveWsRef.current.onclose = null; liveWsRef.current.close() } } catch { /* ignore */ }
    liveWsRef.current = null
    playCursorRef.current = 0
    setSpeaking(false)
  }

  // iOS only lets audio play if it was first "touched" inside a real tap — call this
  // from every voice-related click so later programmatic playback works. Unlocks BOTH
  // the <audio> element (batch-WAV fallback) and the Web Audio context (streamed voice).
  const unlockAudio = () => {
    if (!audioElRef.current) {
      const a = new Audio()
      a.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA='
      a.play().catch(() => {})
      audioElRef.current = a
    }
    try {
      const AC = (window as any).AudioContext || (window as any).webkitAudioContext
      if (!playCtxRef.current) playCtxRef.current = new AC()
      const ctx = playCtxRef.current!
      if (ctx.state === 'suspended') ctx.resume().catch(() => {})
      const buf = ctx.createBuffer(1, 1, 24000)
      const src = ctx.createBufferSource()
      src.buffer = buf; src.connect(ctx.destination); src.start(0)
    } catch { /* ignore */ }
  }

  // fallback: the browser's built-in (robotic) synthesizer
  const synthSay = (text: string, onDone?: () => void) => {
    const synth = window.speechSynthesis
    if (!synth) { onDone?.(); return }
    synth.cancel()
    const u = new SpeechSynthesisUtterance(text)
    if (voiceRef.current) u.voice = voiceRef.current
    u.lang = voiceRef.current?.lang || 'en-CA'
    u.rate = 1.0; u.pitch = 1.0
    const done = () => { setSpeaking(false); onDone?.() }
    u.onend = done
    u.onerror = done
    synth.speak(u)
  }

  // Split into speakable chunks so the first sentence can start playing while the
  // rest are still being generated — this kills the "waits for the whole answer" delay.
  const chunkForSpeech = (t: string): string[] => {
    const parts = t.match(/[^.!?\n]+[.!?]*\s*/g) || [t]
    const out: string[] = []
    let buf = ''
    for (const p of parts) {
      buf += p
      if (buf.trim().length >= 60) { out.push(buf.trim()); buf = '' }
    }
    if (buf.trim()) out.push(buf.trim())
    return out.length ? out : [t]
  }

  const fetchTts = async (text: string): Promise<string | null> => {
    try {
      const r = await fetch('/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) })
      const d = await r.json()
      if (!r.ok || !d.audio) return null
      return `data:${d.mime || 'audio/wav'};base64,${d.audio}`
    } catch { return null }
  }

  // BATCH fallback — natural Gemini voice via the non-streaming TTS model.
  const sayBatch = (t: string, onDone?: () => void, seq?: number) => {
    const mySeq = seq ?? speakSeqRef.current
    const alive = () => speakSeqRef.current === mySeq
    const chunks = chunkForSpeech(t)
    const jobs = chunks.map((c) => fetchTts(c))
    const a = audioElRef.current || new Audio()
    audioElRef.current = a
    const playFrom = async (i: number) => {
      if (!alive()) return
      if (i >= jobs.length) { setSpeaking(false); onDone?.(); return }
      const url = await jobs[i]
      if (!alive()) return
      if (!url) { synthSay(chunks.slice(i).join(' '), () => { if (alive()) { setSpeaking(false); onDone?.() } }); return }
      a.src = url
      a.onended = () => playFrom(i + 1)
      a.onerror = () => playFrom(i + 1)
      a.play().catch(() => { if (alive()) synthSay(chunks.slice(i).join(' '), () => { if (alive()) { setSpeaking(false); onDone?.() } }) })
    }
    playFrom(0)
  }

  // schedule one PCM (16-bit, 24kHz mono) chunk to play right after the previous one
  const playPcmChunk = (b64: string) => {
    const ctx = playCtxRef.current
    if (!ctx) return
    try {
      const bin = atob(b64)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      const pcm = new Int16Array(bytes.buffer)
      if (!pcm.length) return
      const buf = ctx.createBuffer(1, pcm.length, 24000)
      const ch = buf.getChannelData(0)
      for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768
      const src = ctx.createBufferSource()
      src.buffer = buf
      src.connect(ctx.destination)
      const startAt = Math.max(ctx.currentTime + 0.02, playCursorRef.current)
      src.start(startAt)
      playCursorRef.current = startAt + buf.duration
    } catch { /* a bad chunk shouldn't break the stream */ }
  }

  // STREAMING natural voice via the Gemini Live API — falls back to sayBatch then browser voice.
  const sayLive = (t: string, onDone?: () => void) => {
    const seq = ++speakSeqRef.current
    const alive = () => speakSeqRef.current === seq
    const ctx = playCtxRef.current
    if (!ctx || typeof WebSocket === 'undefined') { sayBatch(t, onDone, seq); return }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {})
    playCursorRef.current = 0

    let started = false
    let settled = false
    const fail = () => { if (settled) return; settled = true; if (alive()) sayBatch(t, onDone, seq) }
    const finish = () => {
      if (settled) return; settled = true
      if (!alive()) return
      const remaining = Math.max(0, (playCursorRef.current - ctx.currentTime) * 1000)
      setTimeout(() => { if (alive()) { setSpeaking(false); onDone?.() } }, remaining + 120)
    }

    ;(async () => {
      let token: string, MODEL: string
      try {
        const r = await fetch('/api/live-token', { method: 'POST' })
        const d = await r.json()
        if (!r.ok || !d.token) throw new Error(d.detail || d.error || ('token http ' + r.status))
        token = d.token
        MODEL = d.model || 'models/gemini-3.1-flash-live-preview'
      } catch { fail(); return }
      if (!alive()) return

      const url = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=${token}`
      let ws: WebSocket
      try { ws = new WebSocket(url) } catch { fail(); return }
      liveWsRef.current = ws
      const watchdog = setTimeout(() => { if (!started) { try { ws.close() } catch { /* ignore */ }; fail() } }, 8000)

      ws.onopen = () => {
        ws.send(JSON.stringify({
          setup: {
            model: MODEL,
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Aoede' } } },
            },
            systemInstruction: { parts: [{ text: 'You are a text-to-speech engine. Speak the user message aloud verbatim in a warm, natural tone. Do not add, answer, summarize, or comment — only voice the exact words given.' }] },
          },
        }))
      }
      ws.onmessage = async (ev) => {
        try {
          const raw = typeof ev.data === 'string' ? ev.data : await (ev.data as Blob).text()
          const msg = JSON.parse(raw)
          if (msg.setupComplete) {
            ws.send(JSON.stringify({ clientContent: { turns: [{ role: 'user', parts: [{ text: t }] }], turnComplete: true } }))
            return
          }
          const parts = msg.serverContent?.modelTurn?.parts || []
          for (const p of parts) {
            const data = p.inlineData?.data
            if (data && alive()) { started = true; clearTimeout(watchdog); playPcmChunk(data) }
          }
          if (msg.serverContent?.turnComplete || msg.serverContent?.generationComplete) {
            clearTimeout(watchdog)
            try { ws.close() } catch { /* ignore */ }
          }
        } catch { /* ignore malformed frames */ }
      }
      ws.onerror = () => { clearTimeout(watchdog); if (!started) fail() }
      ws.onclose = () => { clearTimeout(watchdog); if (liveWsRef.current === ws) liveWsRef.current = null; started ? finish() : fail() }
    })()
  }

  const say = (text: string, onDone?: () => void) => {
    const t = plain(text)
    if (!t) { onDone?.(); return }
    setSpeaking(true)
    sayLive(t, onDone)
  }

  const clearVoiceTimers = () => {
    if (noSpeechTimerRef.current) clearTimeout(noSpeechTimerRef.current)
    if (silenceHangTimerRef.current) clearTimeout(silenceHangTimerRef.current)
    noSpeechTimerRef.current = null; silenceHangTimerRef.current = null
  }

  const ensureAudioGraph = (stream: MediaStream) => {
    const AC = (window as any).AudioContext || (window as any).webkitAudioContext
    if (!audioCtxRef.current) audioCtxRef.current = new AC()
    const ctx = audioCtxRef.current!
    if (ctx.state === 'suspended') ctx.resume().catch(() => {})
    const source = ctx.createMediaStreamSource(stream)
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 512
    source.connect(analyser)
    analyserRef.current = analyser
    dataArrRef.current = new Uint8Array(analyser.frequencyBinCount)
  }

  const monitorLoop = () => {
    const analyser = analyserRef.current, arr = dataArrRef.current
    if (analyser && arr) {
      analyser.getByteTimeDomainData(arr as Uint8Array<ArrayBuffer>)
      let sum = 0
      for (let i = 0; i < arr.length; i++) { const v = (arr[i] - 128) / 128; sum += v * v }
      const rms = Math.sqrt(sum / arr.length)
      const lvl = Math.min(1, rms * 9)
      levelRef.current = lvl
      if (voiceBgRef.current) voiceBgRef.current.style.setProperty('--vlevel', lvl.toFixed(3))
      if (rms > SPEAK_THRESHOLD) {
        if (!speechDetectedRef.current) { speechDetectedRef.current = true; if (noSpeechTimerRef.current) { clearTimeout(noSpeechTimerRef.current); noSpeechTimerRef.current = null } }
        if (silenceHangTimerRef.current) clearTimeout(silenceHangTimerRef.current)
        silenceHangTimerRef.current = setTimeout(() => finishSegment(), SILENCE_HANG_MS)
      }
    }
    rafRef.current = requestAnimationFrame(monitorLoop)
  }

  const startLiveCaptions = () => {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    if (!SR) return
    try {
      const r = new SR()
      r.lang = 'en-CA'; r.interimResults = true; r.continuous = true; r.maxAlternatives = 1
      let finals = ''
      r.onresult = (e: any) => {
        let interim = ''
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const res = e.results[i]
          if (res.isFinal) finals += res[0].transcript; else interim += res[0].transcript
        }
        const t = (finals + ' ' + interim).replace(/\s+/g, ' ').trim()
        liveTextRef.current = t
        setLiveText(t)
      }
      r.onerror = () => { /* captions are optional — the recorder is the source of truth */ }
      recogRef.current = r
      r.start()
    } catch { /* ignore */ }
  }
  const stopLiveCaptions = () => { try { recogRef.current?.stop?.() } catch { /* ignore */ } recogRef.current = null }

  const beginSegment = () => {
    const stream = streamRef.current
    if (!stream || !voiceModeRef.current) return
    setVoiceError('')
    speechDetectedRef.current = false
    chunksRef.current = []
    liveTextRef.current = ''; setLiveText('')
    let mr: MediaRecorder
    try {
      const mime = ['audio/webm', 'audio/mp4', 'audio/aac'].find((m) => (window as any).MediaRecorder?.isTypeSupported?.(m)) || ''
      mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined)
    } catch (e: any) { setVoiceError('Could not start the recorder: ' + (e?.message || e)); return }
    mr.ondataavailable = (e) => { if (e.data && e.data.size) chunksRef.current.push(e.data) }
    mr.onstop = () => handleSegmentStop(mr.mimeType)
    mediaRef.current = mr
    setListening(true)
    mr.start()
    startLiveCaptions()
    clearVoiceTimers()
    noSpeechTimerRef.current = setTimeout(() => finishSegment(), NO_SPEECH_TIMEOUT_MS)
    if (!rafRef.current) rafRef.current = requestAnimationFrame(monitorLoop)
  }
  beginSegmentRef.current = beginSegment

  const relisten = () => {
    if (!voiceModeRef.current) return
    if (iosRef.current) setTimeout(() => { if (voiceModeRef.current) beginSegmentRef.current() }, 350)
    else beginSegmentRef.current()
  }

  const finishSegment = () => {
    clearVoiceTimers()
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null }
    stopLiveCaptions()
    try { if (mediaRef.current?.state === 'recording') mediaRef.current.stop() } catch { /* ignore */ }
  }

  const handleSegmentStop = async (mimeType: string) => {
    setListening(false)
    const hadSpeech = speechDetectedRef.current
    const blob = new Blob(chunksRef.current, { type: mimeType || 'audio/webm' })
    if (!hadSpeech || !blob.size) {
      silentAccumRef.current += NO_SPEECH_TIMEOUT_MS
      if (silentAccumRef.current >= MAX_TOTAL_SILENCE_MS) { finishSegment(); setListening(false); return }
      relisten()
      return
    }
    silentAccumRef.current = 0

    const live = liveTextRef.current.trim()
    if (live.length >= 2) {
      lastHeardRef.current = live
      setInput(''); sendRef.current(live)
      return
    }

    setBusy(true)
    try {
      const b64 = await new Promise<string>((res, rej) => {
        const fr = new FileReader()
        fr.onloadend = () => res(String(fr.result).split(',')[1] || '')
        fr.onerror = rej
        fr.readAsDataURL(blob)
      })
      const r = await fetch('/api/transcribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ audio: b64, mime: blob.type }) })
      const d = await r.json()
      setBusy(false)
      if (!r.ok) { setVoiceError(d.error || 'Transcription failed.'); relisten(); return }
      const text = (d.text || '').trim()
      if (text) { lastHeardRef.current = text; setLiveText(text); setInput(''); sendRef.current(text) }
      else { setVoiceError("Didn't catch that — try again."); relisten() }
    } catch (e: any) {
      setBusy(false); setVoiceError('Transcription failed: ' + (e?.message || e))
      relisten()
    }
  }

  const openVoiceStream = () => {
    setVoiceError('')
    if (!navigator.mediaDevices?.getUserMedia) { setVoiceError('This browser has no microphone access API.'); return }
    navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
      streamRef.current = stream
      try { ensureAudioGraph(stream) } catch (e: any) { setVoiceError('Audio setup failed: ' + (e?.message || e)); return }
      silentAccumRef.current = 0
      beginSegment()
    }).catch((e: any) => {
      setVoiceError(
        e?.name === 'NotAllowedError' ? 'Microphone access denied. Enable it in Settings → Safari → Microphone (or the site permissions) and try again.'
        : e?.name === 'NotFoundError' ? 'No microphone was found on this device.'
        : `Microphone error: ${e?.name || ''} ${e?.message || ''}`.trim()
      )
    })
  }

  const onTalk = () => {
    setVoiceError('')
    unlockAudio()
    stopSpeaking()
    if (listening) { finishSegment(); return }
    if (!streamRef.current) { openVoiceStream(); return }
    beginSegment()
  }

  const endVoiceConversation = (fullClose: boolean) => {
    clearVoiceTimers()
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null }
    stopLiveCaptions()
    liveTextRef.current = ''; setLiveText(''); lastHeardRef.current = ''
    try { mediaRef.current?.stop() } catch { /* ignore */ }
    mediaRef.current = null
    try { streamRef.current?.getTracks().forEach((t) => t.stop()) } catch { /* ignore */ }
    streamRef.current = null
    analyserRef.current = null
    silentAccumRef.current = 0
    stopSpeaking()
    setListening(false)
    setVoiceMode(false); voiceModeRef.current = false
    setVoiceError('')
    if (fullClose) onClose()
  }

  const toggleVoice = () => {
    if (!micOK) return
    if (voiceMode) { endVoiceConversation(false); return }
    setVoiceError(''); unlockAudio(); stopSpeaking()
    setVoiceMode(true); voiceModeRef.current = true
    silentAccumRef.current = 0
    openVoiceStream()
  }

  return {
    listening,
    speaking,
    voiceMode,
    voiceModeRef,
    micOK,
    voiceError,
    liveText,
    lastHeardRef,
    levelRef,
    voiceBgRef,
    say,
    stopSpeaking,
    relisten,
    onTalk,
    toggleVoice,
    endVoiceConversation,
  }
}
