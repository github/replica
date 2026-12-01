import { JSDOM } from "jsdom"
import { describe, expect, it } from "vitest"

import { injectPreviewBridge } from "."

const script = '<script src="/__replica/bridge/v3.js"></script>'

function inject(source: string, mount?: string | null) {
  return new TextDecoder().decode(injectPreviewBridge(new TextEncoder().encode(source), mount))
}

describe("injectPreviewBridge()", () => {
  it("inserts the bridge before the first element, after the doctype and leading comments", () => {
    expect(inject("<!doctype html><body><h1>Preview</h1></body>")).toBe(
      `<!doctype html>${script}<body><h1>Preview</h1></body>`,
    )
    expect(inject("\n<!-- build 7 -->\n<!DOCTYPE html>\n<html><head></head></html>")).toBe(
      `\n<!-- build 7 -->\n<!DOCTYPE html>\n${script}<html><head></head></html>`,
    )
    expect(inject("<p>Fragment</p>", "/previews/github/1/2/")).toBe(
      '<script src="/__replica/bridge/v3.js" data-replica-preview-mount="/previews/github/1/2/"></script><p>Fragment</p>',
    )
  })

  it("is not moved by closing head text inside a comment, script or attribute", () => {
    const head =
      '<head><!-- Example: </head> --><script>const end = "</head>"</script><meta content="</head>"></head>'
    const output = inject(`<!doctype html><html>${head}<body></body></html>`)

    expect(output).toBe(`<!doctype html>${script}<html>${head}<body></body></html>`)
    const parsed = new JSDOM(output).window.document
    expect(parsed.head.querySelector('script[src="/__replica/bridge/v3.js"]')).not.toBeNull()
    expect(parsed.compatMode).toBe("CSS1Compat")
  })
})
