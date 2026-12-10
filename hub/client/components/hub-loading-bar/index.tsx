import { VisuallyHidden } from "@primer/react"
import "./styles.css"

export function HubLoadingBar() {
  return (
    <div className="hub-loading-bar" role="status" aria-label="Page loading">
      <VisuallyHidden>Loading page</VisuallyHidden>
    </div>
  )
}
