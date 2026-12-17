import { useState } from "react"

import type { AgentScreenshotPairProps, AgentScreenshotProps } from "./types"
import "./styles.css"

/**
 * Shows the screenshots an agent took before and after a change, side by side. Each
 * image is a full-page PNG and a learning can have many outcomes, so images load only
 * when they scroll near. Hub stops serving an image once screenshot consent is
 * withdrawn, so a failed load says that instead of leaving a broken image.
 */
export function AgentScreenshotPair({ before, after, label }: AgentScreenshotPairProps) {
  return (
    <div className="agent-screenshot-pair">
      {before ? (
        <AgentScreenshot
          key={`before:${before}`}
          caption="Before"
          src={before}
          alt={`Before screenshot of ${label}`}
        />
      ) : null}
      {after ? (
        <AgentScreenshot
          key={`after:${after}`}
          caption="After"
          src={after}
          alt={`After screenshot of ${label}`}
        />
      ) : null}
    </div>
  )
}

function AgentScreenshot({ alt, caption, src }: AgentScreenshotProps) {
  const [failed, setFailed] = useState(false)
  return (
    <figure className="agent-screenshot-pair__figure">
      <figcaption className="agent-screenshot-pair__caption">{caption}</figcaption>
      {failed ? (
        <p className="agent-screenshot-pair__unavailable">
          This screenshot is no longer available.
        </p>
      ) : (
        <a className="agent-screenshot-pair__frame" href={src} target="_blank" rel="noreferrer">
          <img
            alt={alt}
            decoding="async"
            loading="lazy"
            onError={() => setFailed(true)}
            src={src}
          />
        </a>
      )}
    </figure>
  )
}
