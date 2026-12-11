import { useEffect, useRef, useState } from 'react'
import { useBlocker } from 'react-router'

export function useSaveBeforeLeaving({ hasPending, flush, discard }: {
  hasPending: () => boolean
  flush: () => Promise<boolean>
  discard: () => void
}) {
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    currentLocation.pathname !== nextLocation.pathname && hasPending()
  )
  const closing = useRef(false)
  const [confirmation, setConfirmation] = useState<'route' | 'window' | null>(null)

  useEffect(() => {
    if (blocker.state !== 'blocked' || closing.current) return
    let active = true
    void flush().then((saved) => {
      if (!active || closing.current) return
      if (saved) blocker.proceed()
      else setConfirmation('route')
    })
    return () => { active = false }
  }, [blocker, flush])

  useEffect(() => {
    let active = true
    const saveBeforeClose = (event: BeforeUnloadEvent): void => {
      if (!hasPending()) return
      event.preventDefault()
      event.returnValue = false
      if (closing.current) return
      closing.current = true
      // The native close takes priority if a route change was already blocked.
      setConfirmation(null)
      void flush().then((saved) => {
        if (!active) return
        if (saved) {
          closing.current = false
          window.close()
        } else {
          setConfirmation('window')
        }
      })
    }
    window.addEventListener('beforeunload', saveBeforeClose)
    return () => {
      active = false
      window.removeEventListener('beforeunload', saveBeforeClose)
    }
  }, [hasPending, flush])

  const stay = (): void => {
    if (blocker.state === 'blocked') blocker.reset()
    closing.current = false
    setConfirmation(null)
  }

  const discardAndLeave = (): void => {
    if (confirmation === 'window') {
      discard()
      closing.current = false
      window.close()
    } else if (confirmation === 'route' && blocker.state === 'blocked') {
      discard()
      blocker.proceed()
    }
    setConfirmation(null)
  }

  return { confirmation, stay, discardAndLeave }
}
