import type { ShareLinkPasswordLabels } from "@features/share-link-item/types"
import type { SharePasswordFormData } from "@features/share-password-fields/types"

export function sharePasswordFormData(required = true): SharePasswordFormData {
  return {
    labels: {
      label: "Password",
      hint: required
        ? "Generated for you. Copy it now and send it separately from the link; Hub can't show it again. Use at least 16 characters."
        : "Generated for you. Copy it now and send it separately from the link; Hub can't show it again. Use at least 16 characters, or clear it for a link without a password.",
      copy: "Copy password",
      copied: "Password copied",
      copyError: "Copy failed",
      regenerate: "Generate a new password",
      show: "Show password",
      hide: "Hide password",
    },
    required,
    minLength: 16,
    warning: {
      title:
        "Public sharing makes this prototype accessible to anyone with the link and password, including people outside your company.",
      description:
        "Make sure it complies with your company's guidance and data policies before sharing it externally.",
    },
    ...(required ? {} : { blankNote: "Without a password, anyone with the link can open it." }),
  }
}

export function shareLinkPasswordLabels(required = true): ShareLinkPasswordLabels {
  const fields = sharePasswordFormData(required)
  return {
    change: "Change password",
    add: "Add password",
    save: "Save password",
    remove: "Remove password",
    fields: {
      ...fields,
      labels: {
        ...fields.labels,
        hint: "Generated for you. Copy it now; Hub can't show it again. Saving it signs out viewers who used the old password.",
      },
    },
  }
}
