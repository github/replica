import { ImageIcon } from "@primer/octicons-react"

import { HubSpinner } from "@components/hub-spinner"

export function ScreenshotPlaceholder({ id, state }: { id?: string; state: "loading" | "failed" }) {
  return (
    <span className="scrolling-screenshot__placeholder" id={id}>
      {state === "loading" ? (
        <HubSpinner size="small" decorative />
      ) : (
        <ImageIcon size={16} aria-hidden="true" />
      )}
      {state === "loading" ? "Loading preview" : "Preview unavailable"}
    </span>
  )
}
