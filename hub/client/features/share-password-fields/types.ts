import type { SharePasswordFieldLabels } from "@components/share-password-field/types"

export interface SharePasswordFormData {
  labels: SharePasswordFieldLabels
  /** False while a Hub administrator allows public links without a password. */
  required: boolean
  minLength: number
  /** Shown below the field while an optional password is left blank. */
  blankNote?: string
}
