import { GlobeIcon } from "@primer/octicons-react"
import { useSyncExternalStore } from "react"

import { HubEmptyState } from "@components/hub-empty-state"

import "./styles.css"

const narrowMedia = "(max-width: 40rem)"

function subscribeToNarrowViewport(onChange: () => void) {
  const query = window.matchMedia(narrowMedia)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}

export function PreviewUnavailable({
  heading,
  description,
  screenshot,
  narrowScreenshot,
  screenshotAlt,
  openUrl,
}: {
  heading: string
  description: string
  screenshot?: string
  narrowScreenshot?: string
  screenshotAlt?: string
  openUrl?: string
}) {
  const narrowViewport = useSyncExternalStore(
    subscribeToNarrowViewport,
    () => window.matchMedia(narrowMedia).matches,
    () => false,
  )
  return (
    <div className="review-shell__unavailable">
      <HubEmptyState visual={<GlobeIcon size={24} />} heading={heading} description={description} />
      {openUrl ? (
        <a href={openUrl} target="_blank" rel="noopener noreferrer">
          Open preview in a new tab
        </a>
      ) : null}
      {screenshot ? (
        <>
          <a
            href={(narrowViewport && narrowScreenshot) || screenshot}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open saved screenshot
          </a>
          <picture>
            {narrowScreenshot ? <source media={narrowMedia} srcSet={narrowScreenshot} /> : null}
            <img src={screenshot} alt={screenshotAlt ?? "Saved Build screenshot"} />
          </picture>
        </>
      ) : null}
    </div>
  )
}
