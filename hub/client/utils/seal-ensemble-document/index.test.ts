import { describe, expect, it } from "vitest"
import { parse } from "parse5"
import { sealEnsembleDocument } from "."

describe("sealEnsembleDocument", () => {
  it.each([
    "<!doctype html><!-- <head> --><html><head><title>Example</title></head><body></body></html>",
    '<!doctype html><html><head data-test="1"><title>Example</title></head><body></body></html>',
    "<!doctype html><html><body><p>Example</p></body></html>",
  ])("prepends CSP to the parsed head: %s", (html) => {
    const doc = parse(sealEnsembleDocument(html), { scriptingEnabled: false })
    const root = doc.childNodes.find((node) => node.nodeName === "html")
    if (!root || !("childNodes" in root)) throw new Error("No root")
    const head = root.childNodes.find((node) => node.nodeName === "head")
    if (!head || !("childNodes" in head)) throw new Error("No head")
    const first = head.childNodes[0]
    expect(first?.nodeName).toBe("meta")
    expect(first && "attrs" in first && first.attrs).toContainEqual({
      name: "http-equiv",
      value: "Content-Security-Policy",
    })
  })
})
