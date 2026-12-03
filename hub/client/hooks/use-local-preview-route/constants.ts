import { z } from "zod"

import { createByteLimitedStringSchema } from "@utils/create-byte-limited-string-schema"

export const MAX_BROWSER_PREVIEW_URL_LENGTH = 14_000

// Allow a bridge route beyond the save limit so the wrapper can explain why it cannot save it.
const MAX_REPORTED_ROUTE_COMPONENT_BYTES = 16_384

export const PREVIEW_ROUTE_SCHEMA = z
  .strictObject({
    pathname: createByteLimitedStringSchema(MAX_REPORTED_ROUTE_COMPONENT_BYTES, {
      prefix: "/",
      required: true,
    }),
    search: createByteLimitedStringSchema(MAX_REPORTED_ROUTE_COMPONENT_BYTES, { prefix: "?" }),
    hash: createByteLimitedStringSchema(MAX_REPORTED_ROUTE_COMPONENT_BYTES, { prefix: "#" }),
  })
  .refine(({ pathname, search, hash }) => {
    if (
      pathname.startsWith("//") ||
      /[?#]/.test(pathname) ||
      search.includes("#") ||
      /[\\\p{Cc}]/u.test(pathname + search + hash)
    )
      return false
    const origin = "https://preview.invalid"
    const url = URL.parse(pathname + search + hash, origin)
    return url?.origin === origin && !/^\/__replica(?:\/|$)/i.test(url.pathname)
  })
