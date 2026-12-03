import type { ChangeEventHandler, ReactNode, SubmitEventHandler } from "react"

import type { SharePasswordFormData } from "@features/share-password-fields/types"

export interface ShareLinksFormData {
  buildLabel: string | null
  expirationLabel: string
  expirationOptions: Array<{ label: string; value: string }>
  labelLabel: string
  labelMaximumBytes: number
  labelPlaceholder: string
  submitLabel: string
  /** Present only when this Hub can protect links with a password. */
  password?: SharePasswordFormData
}

type ShareLinksFormFields = {
  data: ShareLinksFormData
  hiddenFields?: ReactNode
  details?: ReactNode
  afterFields?: ReactNode
  label?: string
  onLabelChange?: ChangeEventHandler<HTMLInputElement>
  expiration?: string
  onExpirationChange?: ChangeEventHandler<HTMLSelectElement>
  disabled?: boolean
  fieldsDisabled?: boolean
  busy?: boolean
  error?: string
  /** A new value replaces the generated password, such as after a link is created. */
  passwordDraftKey?: number
}

export type ShareLinksFormProps = ShareLinksFormFields &
  (
    | { action: string; onSubmit?: never }
    | { action?: never; onSubmit: SubmitEventHandler<HTMLFormElement> }
  )
