import { useMemo } from "react"

import { sealEnsembleDocument } from "@utils/seal-ensemble-document"

import "./styles.css"

export interface EnsembleArtifactPreviewProps {
  html: string
  /** Names the frame for assistive technology, such as "Loom proposal preview". */
  title: string
}

/**
 * Shows an artifact in a sealed frame: a unique opaque origin with scripts, forms, popups, and
 * navigation disabled, and a content security policy that refuses every network request.
 */
export function EnsembleArtifactPreview({ html, title }: EnsembleArtifactPreviewProps) {
  const document = useMemo(() => sealEnsembleDocument(html), [html])
  return (
    <iframe
      className="ensemble-artifact-preview"
      title={title}
      sandbox=""
      referrerPolicy="no-referrer"
      srcDoc={document}
      loading="lazy"
    />
  )
}
