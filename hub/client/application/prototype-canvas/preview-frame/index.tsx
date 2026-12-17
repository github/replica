import { useState } from "react"
import type { Ref } from "react"

import { HubAlert } from "@components/hub-alert"
import { copy } from "@utils/prototype-canvas/en"

type Props = {
  frameKey: number
  frameRef?: Ref<HTMLIFrameElement>
  title: string
  source: string
  appearance: "light" | "dark"
  healthError: string
  startPageError?: string
}

export function CanvasPreviewFrame({
  frameKey,
  frameRef,
  title,
  source,
  appearance,
  healthError,
  startPageError,
}: Props) {
  // Dismissing hides only this message; a different start page error appears again.
  const [dismissedStartPageError, setDismissedStartPageError] = useState<string>()
  const visibleStartPageError =
    startPageError && startPageError !== dismissedStartPageError ? startPageError : null
  return (
    <>
      <iframe
        key={frameKey}
        ref={frameRef}
        className="prototype-frame"
        title={title}
        src={source}
        style={{ colorScheme: appearance, backgroundColor: "var(--hub-canvas-default)" }}
      />
      {healthError || visibleStartPageError ? (
        <div className="canvas-shell__alerts">
          {healthError ? (
            <HubAlert variant="critical" layout="compact" title={healthError} />
          ) : null}
          {visibleStartPageError ? (
            <HubAlert
              variant="warning"
              layout="compact"
              title={visibleStartPageError}
              dismissLabel={copy.dismissStartPageError}
              onDismiss={() => setDismissedStartPageError(visibleStartPageError)}
            />
          ) : null}
        </div>
      ) : null}
    </>
  )
}
