import type { ShareLinkPasswordLabels } from "@features/share-link-item/types"

import { sharePasswordFormData } from "./share-password-form-data"

export function shareLinkPasswordLabels(required = true): ShareLinkPasswordLabels {
  const fields = sharePasswordFormData(required)
  return {
    change: "Change password",
    add: "Add password",
    save: "Save password",
    remove: "Remove password",
    removeNote: "Removing the password lets anyone with the link open it.",
    fields: {
      ...fields,
      labels: {
        ...fields.labels,
        hint: "Generated for you. Copy it now; Hub can't show it again. Saving it signs out viewers who used the old password.",
      },
    },
  }
}
