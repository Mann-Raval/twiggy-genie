import { useEffect, useRef, useState } from 'react'

type Recognition = {
  lang: string
  continuous: boolean
  interimResults: boolean
  onstart: (() => void) | null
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

export function useDictation() {
  const [phase, setPhase] = useState<'idle' | 'starting' | 'listening' | 'finishing'>('idle')
  const [status, setStatus] = useState('')
  const [transcript, setTranscript] = useState('')
  const active = useRef<Recognition | null>(null)
  const Recognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition

  useEffect(() => () => {
    const session = active.current
    active.current = null
    session?.abort()
  }, [])

  function cancel() {
    const session = active.current
    active.current = null
    session?.abort()
    setPhase('idle')
    setStatus('')
    setTranscript('')
  }

  function toggle(accept: (transcript: string) => boolean) {
    if (active.current) {
      if (phase === 'starting') cancel()
      else {
        setPhase('finishing')
        setStatus('Finishing transcription…')
        active.current.stop()
      }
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
      active.current = recognition
      function finish(text: string, error?: string) {
        if (active.current !== recognition) return
        active.current = null
        setPhase('idle')
        setTranscript('')
        if (text && !accept(text)) {
          setStatus('The transcript is too long. Shorten your draft and try again.')
        } else {
          setStatus(error ?? (text ? 'Review the transcript, then send it.' : errors['no-speech']))
        }
      }
      recognition.onstart = () => {
        if (active.current !== recognition) return
        setPhase('listening')
        setStatus('Listening… tap Stop when you’re done.')
      }
      recognition.onresult = event => {
        if (active.current !== recognition) return
        const results = Array.from(event.results)
        const text = (parts: typeof results) => parts.map(result => result[0]?.transcript.trim()).filter(Boolean).join(' ')
        latest = text(results)
        finalized = text(results.filter(result => result.isFinal))
        setTranscript(latest)
      }
      recognition.onerror = event => {
        finish(finalized, errors[event.error] ?? 'Voice input is unavailable right now. You can still type your message.')
      }
      recognition.onend = () => finish(latest)
      recognition.start()
    } catch {
      if (active.current === session) active.current = null
      setPhase('idle')
      setStatus('Couldn’t start the microphone. You can still type your message.')
    }
  }

  return { phase, status, transcript, toggle, cancel }
}
