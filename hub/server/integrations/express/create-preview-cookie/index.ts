import { previewCookieName } from "../preview-cookie-name/index.ts"

export function createPreviewCookie(input: {
  value: string
  expiresAt: Date
  secure: boolean
}): string {
  return [
    `${previewCookieName("preview", input.secure)}=${encodeURIComponent(input.value)}`,
    "Path=/",
    "HttpOnly",
    // Browsers reject SameSite=None without Secure, so plain HTTP previews keep a Lax cookie.
    input.secure ? "SameSite=None" : "SameSite=Lax",
    input.secure ? "Secure" : null,
    `Expires=${input.expiresAt.toUTCString()}`,
  ]
    .filter(Boolean)
    .join("; ")
}
