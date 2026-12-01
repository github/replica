import { sharePreviewCookieName } from "../preview-cookie-name/index.ts"

export function createSharePreviewCookie(input: { value: string; expiresAt: Date }) {
  return [
    `${sharePreviewCookieName}=${encodeURIComponent(input.value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=None",
    "Secure",
    `Expires=${input.expiresAt.toUTCString()}`,
  ].join("; ")
}
