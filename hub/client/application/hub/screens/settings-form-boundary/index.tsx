import { VisuallyHidden } from "@primer/react"
import type { PropsWithChildren } from "react"

import { FormBoundary } from "@application/hub/form-boundary"

export function SettingsFormBoundary({
  children,
  busy,
  error,
  notice,
  onSubmit,
  shouldIntercept,
}: PropsWithChildren<{
  busy: boolean
  error?: string | null
  notice?: string | null
  onSubmit: (input: FormData) => void
  shouldIntercept?: (form: HTMLFormElement) => boolean
}>) {
  return (
    <FormBoundary
      busy={busy}
      error={error}
      notice={notice}
      onSubmit={onSubmit}
      shouldIntercept={shouldIntercept}
    >
      {busy ? <VisuallyHidden role="status">Updating settings…</VisuallyHidden> : null}
      {children}
    </FormBoundary>
  )
}
