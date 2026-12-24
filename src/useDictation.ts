import { useEffect, useRef, useState } from 'react'

type Recognition = {
  lang: string
  onstart: (() => void) | null
  onend: (() => void) | null
  onerror: ((event: { error: string }) => void) | null
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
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
      let heard = false
      active.current = recognition
      recognition.onstart = () => {
        if (active.current !== recognition) return
        setPhase('listening')
        setStatus('Listening… tap Stop when you’re done.')
      }
      recognition.onresult = event => {
        if (active.current !== recognition || heard) return
        const transcript = Array.from(event.results, result => result[0]?.transcript ?? '').join(' ').trim()
        if (!transcript) return
        heard = true
        setStatus(accept(transcript) ? 'Review the transcript, then send it.' : 'The transcript is too long. Shorten your draft and try again.')
      }
      recognition.onerror = event => {
        if (active.current !== recognition) return
        active.current = null
        setPhase('idle')
        setStatus(errors[event.error] ?? 'Voice input is unavailable right now. You can still type your message.')
      }
      recognition.onend = () => {
        if (active.current !== recognition) return
        active.current = null
        setPhase('idle')
        if (!heard) setStatus(errors['no-speech'])
      }
      recognition.start()
    } catch {
      if (active.current === session) active.current = null
      setPhase('idle')
      setStatus('Couldn’t start the microphone. You can still type your message.')
    }
  }

  return { phase, status, toggle, cancel }
}
