import { Suspense, lazy, useEffect, useState } from "react"

import type { ScenePageProps } from "./types"

const SlackSurface = lazy(() => import("@platforms/slack"))
const TeamsSurface = lazy(() => import("@platforms/teams"))

const toastDuration = 3000

/** Holds the interactive state of one scene: which overlay is open and which toast is showing. */
export function ScenePage({ scene, onGoTo }: ScenePageProps) {
  const [overlayId, setOverlayId] = useState(scene.initialOverlay)
  const [toast, setToast] = useState<string>()

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(undefined), toastDuration)
    return () => window.clearTimeout(timer)
  }, [toast])

  function onAction(actionId: string) {
    const action = scene.actions?.[actionId]
    if (!action) return
    if ("goTo" in action) onGoTo(action.goTo)
    else if ("open" in action) setOverlayId(action.open)
    else if ("close" in action) setOverlayId(undefined)
    else {
      setToast(action.toast)
      setOverlayId(undefined)
    }
  }

  const shared = { overlayId, toast, onAction, onCloseOverlay: () => setOverlayId(undefined) }

  return (
    <Suspense fallback={null}>
      {scene.platform === "slack" ? (
        <SlackSurface scene={scene} {...shared} />
      ) : (
        <TeamsSurface scene={scene} {...shared} />
      )}
    </Suspense>
  )
}
