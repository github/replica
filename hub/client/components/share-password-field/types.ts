export interface SharePasswordFieldLabels {
  label: string
  hint: string
  copy: string
  copied: string
  copyError: string
  regenerate: string
  show: string
  hide: string
}

export interface SharePasswordFieldProps {
  labels: SharePasswordFieldLabels
  name: string
  /** A required field rejects an empty value; an optional one can be cleared. */
  required: boolean
  minLength: number
  disabled?: boolean
  /** Returns a new password for the initial value and each regeneration. */
  generate: () => string
  onValueChange?: (value: string) => void
}
