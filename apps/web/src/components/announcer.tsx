import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react'

const AnnounceContext = createContext<(message: string) => void>(() => {})

/** A polite live region so screen reader users hear the result of moves and edits. */
export function AnnouncerProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  // Clearing first makes the same text change twice in a row, so it is read out again.
  const announce = useCallback((text: string) => {
    clearTimeout(timer.current)
    setMessage('')
    timer.current = setTimeout(() => setMessage(text), 50)
  }, [])
  return (
    <AnnounceContext.Provider value={announce}>
      {children}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {message}
      </div>
    </AnnounceContext.Provider>
  )
}

export const useAnnounce = (): ((message: string) => void) => useContext(AnnounceContext)
