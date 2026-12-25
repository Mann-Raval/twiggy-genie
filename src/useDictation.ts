import { useEffect, useRef, useState } from 'react'

type Recognition = {
  lang: string
  continuous: boolean
  interimResults: boolean
  onstart: (() => void) | null
  onspeechstart: (() => void) | null
  onspeechend: (() => void) | null
  onend: (() => void) | null
  onerror: ((event: { error: string }) => void) | null
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

const browser = window as Window & {
  SpeechRecognition?: new () => Recognition
  webkitSpeechRecognition?: new () => Recognition
}

const errors: Record<string, string> = {
  'not-allowed': 'Microphone access was denied. Allow it in your browser or type your message.',
  'service-not-allowed': 'Your browser blocked voice input. You can still type your message.',
  'audio-capture': 'No microphone is available. You can still type your message.',
  'no-speech': 'No speech detected. Try again or type your message.',
}
const pauseMs = 2500
const initialSilenceMs = 6500

export function useDictation() {
  const [phase, setPhase] = useState<'idle' | 'starting' | 'listening' | 'finishing'>('idle')
  const [status, setStatus] = useState('')
  const [transcript, setTranscript] = useState('')
  const active = useRef<{ recognition: Recognition; stop: () => void } | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const Recognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition

  useEffect(() => () => {
    const session = active.current
    active.current = null
    window.clearTimeout(timer.current)
    session?.recognition.abort()
  }, [])

  function cancel() {
    const session = active.current
    active.current = null
    window.clearTimeout(timer.current)
    session?.recognition.abort()
    setPhase('idle')
    setStatus('')
    setTranscript('')
  }

  function toggle(accept: (transcript: string) => boolean) {
    if (active.current) {
      if (phase === 'starting') cancel()
      else active.current.stop()
      return
    }
    if (!Recognition || !window.isSecureContext) {
      setStatus('Voice input is unavailable in this browser. You can still type your message.')
      return
    }
    setPhase('starting')
    setStatus('Starting microphone. Your browser may process the audio online.')
    let session: Recognition | undefined
    try {
      const recognition = new Recognition()
      session = recognition
      recognition.lang = 'en-IN'
      recognition.interimResults = true
      recognition.continuous = true
      let latest = ''
      let finalized = ''
      let lastSpeechActivity = 0
      let stopping = false
      const isCurrent = () => active.current?.recognition === recognition
      function finish(text: string, error?: string) {
        if (!isCurrent()) return
        active.current = null
        window.clearTimeout(timer.current)
        setPhase('idle')
        setTranscript('')
        if (text && !accept(text)) {
          setStatus('The transcript is too long. Shorten your draft and try again.')
        } else {
          setStatus(error ?? (text ? 'Review the transcript, then send it.' : errors['no-speech']))
        }
      }
      function stop() {
        if (!isCurrent() || stopping) return
        stopping = true
        window.clearTimeout(timer.current)
        setPhase('finishing')
        setStatus('Finishing transcription…')
        timer.current = window.setTimeout(() => {
          finish(latest)
          recognition.abort()
        }, 500)
        recognition.stop()
      }
      function waitForSilence(ms: number) {
        if (!isCurrent() || stopping) return
        window.clearTimeout(timer.current)
        timer.current = window.setTimeout(stop, ms)
      }
      function noteSpeechActivity() {
        lastSpeechActivity = performance.now()
        waitForSilence(latest ? pauseMs : initialSilenceMs)
      }
      active.current = { recognition, stop }
      recognition.onstart = () => {
        if (!isCurrent()) return
        setPhase('listening')
        setStatus('Listening… pause to review or press Send.')
        noteSpeechActivity()
      }
      recognition.onspeechstart = () => {
        if (!isCurrent() || stopping) return
        noteSpeechActivity()
      }
      recognition.onspeechend = () => {
        waitForSilence(Math.max(0, pauseMs - (performance.now() - lastSpeechActivity)))
      }
      recognition.onresult = event => {
        if (!isCurrent()) return
        const results = Array.from(event.results)
        const text = (parts: typeof results) => parts.map(result => result[0]?.transcript.trim()).filter(Boolean).join(' ')
        const recognized = text(results)
        finalized = text(results.filter(result => result.isFinal))
        if (recognized !== latest) {
          latest = recognized
          setTranscript(latest)
          if (latest) noteSpeechActivity()
        }
      }
      recognition.onerror = event => {
        finish(finalized, errors[event.error] ?? 'Voice input is unavailable right now. You can still type your message.')
      }
      recognition.onend = () => finish(latest)
      recognition.start()
    } catch {
      if (active.current?.recognition === session) active.current = null
      window.clearTimeout(timer.current)
      setPhase('idle')
      setStatus('Couldn’t start the microphone. You can still type your message.')
    }
  }

  return { phase, status, transcript, toggle, cancel }
}
