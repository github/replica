import { describe, expect, it } from "vitest"

import { readShareState, targetShareVariables } from "./index.ts"

describe("public sharing settings", () => {
  it.each([
    ["another hostname", "links.example.net"],
    ["no hostname", undefined],
  ])("blocks changing a bound custom domain to %s while sharing stays on", (_, hostname) => {
    const current = { reader: "enabled", writer: true, boundHostname: "share.example.net" } as const

    expect(() =>
      targetShareVariables({ reader: "on", ...(hostname && { hostname }) }, current, { dnsReady: true }),
    ).toThrow(/already bound to share\.example\.net/)
  })

  it.each([
    ["another state format", { format_version: "0.2", values: {} }],
    ["child modules", { format_version: "1.0", values: { root_module: { resources: [], child_modules: [{}] } } }],
    ["unreadable resources", { format_version: "1.0", values: { root_module: { resources: {} } } }],
  ])("blocks saved state with %s instead of treating it as empty", (_, snapshot) => {
    expect(() => readShareState(snapshot)).toThrow(/unexpected shape/)
  })
})
