import { previewCookieName } from "../constants.ts"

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
