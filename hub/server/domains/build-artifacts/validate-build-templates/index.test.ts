import { describe, expect, it } from "vitest"

import { templateReturnPath } from "../../build-preview/read-template-manifest/index.ts"
import { BuildPackageError } from "../errors.ts"
import { validateBuildTemplates } from "./index.ts"

const template = {
  id: "checkout",
  name: "Checkout",
  category: "Flows",
  description: "The checkout flow.",
  path: "/checkout?step=1#summary",
}

describe("validateBuildTemplates", () => {
  it("accepts a version 1 templates document", () => {
    expect(() => validateBuildTemplates({ version: 1, templates: [template] })).not.toThrow()
  })

  it("imports only routes the saved-template catalog can read", () => {
    for (const path of [
      "/checkout?step=1#summary",
      "/search?path=C%3A%5CUsers",
      "/search?q=%2Fhome",
      "/?q=%01",
      "/#a%5Cb",
      "/__REPLICA/x",
      "/templates/caf%C3%A9?mode=edit",
    ]) {
      let imported = true
      try {
        validateBuildTemplates({ version: 1, templates: [{ ...template, path }] })
      } catch {
        imported = false
      }
      if (imported) expect(templateReturnPath(path), path).not.toBeNull()
    }
  })

  it.each([
    ["an unknown document key", { version: 1, templates: [], hub: {} }],
    ["another version", { version: 2, templates: [] }],
    ["too many templates", { version: 1, templates: Array(13).fill(template) }],
    ["an unknown template key", { version: 1, templates: [{ ...template, extra: 1 }] }],
    ["the default ID", { version: 1, templates: [{ ...template, id: "default" }] }],
    ["duplicate IDs", { version: 1, templates: [template, template] }],
    ["a blank name", { version: 1, templates: [{ ...template, name: " " }] }],
    ["control characters", { version: 1, templates: [{ ...template, category: "a\u0007" }] }],
    ["an external route", { version: 1, templates: [{ ...template, path: "//evil.test" }] }],
    ["a traversal route", { version: 1, templates: [{ ...template, path: "/a/%2e%2e/b" }] }],
    ["a reserved route", { version: 1, templates: [{ ...template, path: "/__replica/x" }] }],
    ["invalid encoding", { version: 1, templates: [{ ...template, path: "/%zz" }] }],
    [
      "an encoded backslash in the query",
      { version: 1, templates: [{ ...template, path: "/search?path=C%3A%5CUsers" }] },
    ],
    [
      "a reserved route in capitals",
      { version: 1, templates: [{ ...template, path: "/__REPLICA/x" }] },
    ],
  ])("rejects %s", (_label, value) => {
    expect(() => validateBuildTemplates(value)).toThrow(BuildPackageError)
  })
})
