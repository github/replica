import { z } from "zod"

import { createByteLimitedStringSchema } from "@utils/create-byte-limited-string-schema"
import { MAX_BROWSER_ROUTE_REPORT_LENGTH } from "@utils/prototype-canvas/browser-route"

export const PREVIEW_ROUTE_SCHEMA = z
  .strictObject({
    pathname: createByteLimitedStringSchema(MAX_BROWSER_ROUTE_REPORT_LENGTH, {
      prefix: "/",
      required: true,
    }),
    search: createByteLimitedStringSchema(MAX_BROWSER_ROUTE_REPORT_LENGTH, { prefix: "?" }),
    hash: createByteLimitedStringSchema(MAX_BROWSER_ROUTE_REPORT_LENGTH, { prefix: "#" }),
  })
  .refine(({ pathname, search, hash }) => {
    if (
      pathname.length + search.length + hash.length > MAX_BROWSER_ROUTE_REPORT_LENGTH ||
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
