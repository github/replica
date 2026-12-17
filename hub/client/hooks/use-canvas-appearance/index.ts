import { useState } from "react"

type Appearance = "light" | "dark"

export function useCanvasAppearance(initialAppearance?: Appearance) {
  const [appearance, setAppearance] = useState<Appearance>(() => {
    if (initialAppearance) return initialAppearance
    const state: unknown = window.history.state
    if (state && typeof state === "object" && "replicaCanvasAppearance" in state) {
      const saved = state.replicaCanvasAppearance
      if (saved === "light" || saved === "dark") return saved
    }
    return window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ? "dark" : "light"
  })

  function selectAppearance(next: Appearance) {
    // Keep the choice on this panel's history entry when its renderer reloads.
    if (!initialAppearance) {
      const state: unknown = window.history.state
      window.history.replaceState(
        { ...(state && typeof state === "object" ? state : {}), replicaCanvasAppearance: next },
        "",
      )
    }
    setAppearance(next)
  }

  return { appearance, setAppearance: selectAppearance }
}
