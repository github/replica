import { CheckIcon, CopyIcon } from "@primer/octicons-react"
import { useState } from "react"

import { IconButton, VisuallyHidden } from "@primer/react"
import { copyBuildLinkCopy } from "./en"

export function CopyBuildLinkButton({ url, buildNumber }: { url: string; buildNumber: number }) {
  const [result, setResult] = useState<{ url: string; status: "copied" | "failed" } | null>(null)
  const status = result?.url === url ? result.status : null
  const label =
    status === "copied"
      ? copyBuildLinkCopy.copied(buildNumber)
      : copyBuildLinkCopy.copy(buildNumber)

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setResult({ url, status: "copied" })
    } catch {
      setResult({ url, status: "failed" })
    }
  }

  return (
    <>
      <IconButton
        icon={status === "copied" ? CheckIcon : CopyIcon}
        aria-label={label}
        description={label}
        variant="invisible"
        size="small"
        onClick={() => void copy()}
      />
      <VisuallyHidden aria-live="polite">{status === "copied" ? label : ""}</VisuallyHidden>
      {status === "failed" ? (
        <span role="alert">
          {copyBuildLinkCopy.error} <a href={url}>{copyBuildLinkCopy.build(buildNumber)}</a>
        </span>
      ) : null}
    </>
  )
}
