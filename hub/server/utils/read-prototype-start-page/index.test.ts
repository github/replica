import { describe, expect, it } from "vitest"

import { readPrototypeStartPage } from "."

function read(content: string) {
  return readPrototypeStartPage(Buffer.from(content))
}

describe("readPrototypeStartPage()", () => {
  it.each([
    ['{"startPage":"/settings?tab=team#members"}', "/settings?tab=team#members"],
    ['{"name":"Legacy","startPage":"/checkout","template":{"id":1}}', "/checkout"],
  ])("reads the local route from %s", (content, startPage) => {
    expect(read(content)).toBe(startPage)
  })

  it.each([
    ["malformed JSON", '{"startPage":"/settings",}'],
    ["an array", '[{"startPage":"/settings"}]'],
    ["a string", '"/settings"'],
    ["null", "null"],
    ["a missing route", '{"name":"Legacy"}'],
    ["a non-string route", '{"startPage":["/settings"]}'],
  ])("rejects %s", (_kind, content) => {
    expect(read(content)).toBeNull()
  })

  it.each(["//evil.example", "/../x", "/%2e%2e/x", "/__replica/x", "settings", "https://x"])(
    "rejects the unsafe route %s",
    (startPage) => {
      expect(read(JSON.stringify({ startPage }))).toBeNull()
    },
  )

  it("rejects content that is not valid UTF-8", () => {
    const content = Buffer.concat([
      Buffer.from('{"startPage":"/'),
      Buffer.from([0xff]),
      Buffer.from('"}'),
    ])

    expect(readPrototypeStartPage(content)).toBeNull()
  })
})
