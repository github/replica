import { describe, expect, it } from "vitest"

import { ensembleDocumentByteLimit } from "../constants.ts"
import { auditEnsembleDocument } from "."

function page(body: string) {
  return `<!doctype html><html><head><title>Setup</title></head><body>${body}</body></html>`
}

function violationCodes(html: string) {
  const audit = auditEnsembleDocument(html)
  return audit.ok ? [] : audit.violations.map((violation) => violation.code)
}

describe("auditEnsembleDocument()", () => {
  it("accepts a self-contained document", () => {
    expect(auditEnsembleDocument(page('<p class="lead">Connect a repository</p>')).ok).toBe(true)
  })

  it.each([
    ["an unterminated tag", "<p>Connect</p><p"],
    ["an unterminated comment", "<p>Connect</p><!-- note"],
    ["an unterminated quoted attribute", '<p class="lead>Connect</p>'],
    ["a repeated attribute", '<p title="a" title="b">Connect</p>'],
    ["a repeated attribute in different case", '<p title="a" TITLE="b">Connect</p>'],
    ["a processing instruction", '<?xml-stylesheet href="https://evil.example/a.xsl"?>'],
    ["an unclosed script", "<script>track()"],
    ["an unclosed style", "<style>p { color: red }"],
  ])("rejects %s as unparseable", (_case, body) => {
    expect(violationCodes(page(body))).toEqual(["document_unparseable"])
  })

  it.each(["html", "head", "body"])("requires a <%s> element", (landmark) => {
    const html = page("<p>Connect</p>").replace(`<${landmark}>`, "").replace(`</${landmark}>`, "")

    expect(violationCodes(html)).toEqual(["document_missing_landmarks"])
  })

  it.each(["frame", "frameset", "object", "embed", "base", "link", "portal"])(
    "forbids <%s> elements",
    (element) => {
      expect(violationCodes(page(`<${element}></${element}>`))).toContain(
        "document_forbidden_element",
      )
    },
  )

  it.each(["action", "formaction", "poster", "data", "background", "ping"])(
    "rejects an external URL in the %s attribute",
    (attribute) => {
      expect(violationCodes(page(`<div ${attribute}="https://evil.example/x"></div>`))).toEqual([
        "document_external_reference",
      ])
    },
  )

  it.each([
    '<img srcset="data:image/png;base64,AAAA 1x, https://example.invalid/a.png 2x">',
    '<noscript><a href="https://example.invalid">Continue</a></noscript>',
  ])("rejects a hidden external reference: %s", (body) => {
    expect(violationCodes(page(body))).toContain("document_external_reference")
  })

  it("rejects a data URL that is not an image", () => {
    expect(
      violationCodes(page('<a href="data:text/html,<script>alert(1)</script>">Go</a>')),
    ).toContain("document_external_reference")
  })

  it("measures the size limit in UTF-8 bytes rather than characters", () => {
    const shell = page("<p></p>")
    const room = ensembleDocumentByteLimit - Buffer.byteLength(shell, "utf8")
    const atLimit = page(`<p>${"a".repeat(room)}</p>`)
    const overLimitInBytes = page(`<p>${"é".repeat(Math.ceil((room + 1) / 2))}</p>`)

    expect(auditEnsembleDocument(atLimit).ok).toBe(true)
    expect(overLimitInBytes.length).toBeLessThanOrEqual(ensembleDocumentByteLimit)
    expect(violationCodes(overLimitInBytes)).toEqual(["document_too_large"])
  })

  it.each([
    [
      "an SVG xlink:href to another origin",
      '<svg><use xlink:href="https://evil.example/s.svg#i"></use></svg>',
    ],
    [
      "a CSS image-set() string URL",
      "<p style=\"background: image-set('https://evil.example/a.png' 1x)\">x</p>",
    ],
  ])("rejects %s as an external reference", (_case, body) => {
    expect(violationCodes(page(body))).toContain("document_external_reference")
  })
})
