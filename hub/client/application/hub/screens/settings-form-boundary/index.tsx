import type { PropsWithChildren } from "react"

import { HubVisuallyHidden } from "@components/hub-visually-hidden"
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
      {busy ? <HubVisuallyHidden role="status">Updating settings…</HubVisuallyHidden> : null}
      {children}
    </FormBoundary>
  )
}
