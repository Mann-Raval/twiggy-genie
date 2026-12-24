import { useEffect, useRef, useState } from 'react'

export function useReadAloud() {
  const utterance = useRef<SpeechSynthesisUtterance | null>(null)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const supported = 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window

  useEffect(() => () => {
    if (!utterance.current) return
    utterance.current = null
    window.speechSynthesis.cancel()
  }, [])

  function stop() {
    if (utterance.current) {
      utterance.current = null
      window.speechSynthesis.cancel()
    }
    setReading(false)
    setError('')
  }

  function toggle(text: string) {
    const wasReading = !!utterance.current
    stop()
    if (!supported || wasReading || !text.trim()) return
    const speech = new SpeechSynthesisUtterance(text.replace(/₹\s*([\d,]+(?:\.\d+)?)/g, '$1 rupees'))
    const voices = window.speechSynthesis.getVoices()
    speech.voice = voices.find(voice => voice.lang.toLowerCase() === 'en-in') ?? null
    speech.lang = speech.voice?.lang ?? 'en-IN'
    utterance.current = speech
    const finish = () => {
      if (utterance.current !== speech) return false
      utterance.current = null
      setReading(false)
      return true
    }
    speech.onend = finish
    speech.onerror = () => { if (finish()) setError('Couldn’t read this reply aloud on your device.') }
    setReading(true)
    try {
      window.speechSynthesis.speak(speech)
    } catch {
      if (finish()) setError('Couldn’t read this reply aloud on your device.')
    }
  }

  return { supported, reading, error, toggle, stop }
}
