import { useEffect, useLayoutEffect, useState } from 'react'

type Theme = 'light' | 'dark'
const key = 'twiggy-theme'
const preferenceQuery = '(prefers-color-scheme: dark)'

function savedTheme(): Theme | null {
  try {
    const saved = localStorage.getItem(key)
    return saved === 'light' || saved === 'dark' ? saved : null
  } catch {
    return null
  }
}

export function useTheme() {
  const [selected, setSelected] = useState(savedTheme)
  const [system, setSystem] = useState<Theme>(() => matchMedia(preferenceQuery).matches ? 'dark' : 'light')
  const theme = selected ?? system
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#19151c' : '#fff9ee')
  }, [theme])
  useEffect(() => {
    const media = matchMedia(preferenceQuery)
    const update = (event: MediaQueryListEvent) => setSystem(event.matches ? 'dark' : 'light')
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  return {
    theme,
    toggleTheme() {
      const next = theme === 'dark' ? 'light' : 'dark'
      setSelected(next)
      try { localStorage.setItem(key, next) } catch { /* The theme still works in this tab. */ }
    },
  }
}
