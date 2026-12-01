import { previewCookieName } from "../preview-cookie-name/index.ts"

export function createPreviewCookie(input: { value: string; expiresAt: Date }): string {
  return [
    `${previewCookieName}=${encodeURIComponent(input.value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=None",
    "Secure",
    `Expires=${input.expiresAt.toUTCString()}`,
  ].join("; ")
}
