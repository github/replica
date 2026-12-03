import type { SharePasswordFieldLabels } from "@components/share-password-field/types"

export interface SharePasswordFormData {
  labels: SharePasswordFieldLabels
  /** False while a Hub administrator allows public links without a password. */
  required: boolean
  minLength: number
  /** Explains who can open a public link before it is created or changed. */
  warning: { title: string; description: string }
  /** Added to the warning while an optional password is left blank. */
  blankNote?: string
}
