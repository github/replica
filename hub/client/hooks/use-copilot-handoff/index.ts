import { useLayoutEffect, useRef, useState } from "react"

export function useCopilotHandoff(authorize: (() => Promise<boolean | "copy">) | undefined) {
  const pendingCheck = useRef<symbol | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useLayoutEffect(
    () => () => {
      pendingCheck.current = null
    },
    [],
  )

  async function prepare(openDialog: () => void, offerCopy?: () => void) {
    if (!authorize) {
      openDialog()
      return
    }
    if (pendingCheck.current !== null) return
    const check = Symbol()
    pendingCheck.current = check
    setPending(true)
    setError(null)
    try {
      const permission = await authorize()
      if (pendingCheck.current !== check) return
      if (permission === true) openDialog()
      else if (permission === "copy" && offerCopy) offerCopy()
      else setError("You do not have permission to create a prototype in this repository.")
    } catch {
      if (pendingCheck.current === check)
        setError("Hub could not check repository access. Try again.")
    } finally {
      if (pendingCheck.current === check) {
        pendingCheck.current = null
        setPending(false)
      }
    }
  }

  return { prepare, pending, error }
}
