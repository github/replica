import { ImageIcon } from "@primer/octicons-react"
import { Spinner } from "@primer/react"

export function ScreenshotPlaceholder({ id, state }: { id?: string; state: "loading" | "failed" }) {
  return (
    <span className="scrolling-screenshot__placeholder" id={id}>
      {state === "loading" ? (
        <Spinner size="small" srText={null} aria-hidden="true" />
      ) : (
        <ImageIcon size={16} aria-hidden="true" />
      )}
      {state === "loading" ? "Loading preview" : "Preview unavailable"}
    </span>
  )
}
