import type { Ref } from "react"

import { HubAlert } from "@components/hub-alert"

type Props = {
  frameKey: number
  frameRef?: Ref<HTMLIFrameElement>
  title: string
  source: string
  appearance: "light" | "dark"
  healthError: string
}

export function CanvasPreviewFrame({
  frameKey,
  frameRef,
  title,
  source,
  appearance,
  healthError,
}: Props) {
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
      {healthError ? (
        <HubAlert
          className="canvas-shell__health"
          variant="critical"
          layout="compact"
          title={healthError}
        />
      ) : null}
    </>
  )
}
