import { describe, expect, it } from "vitest"

import { markdownToHtml } from "./markdown"

describe("markdownToHtml", () => {
  it("escapes HTML so scene text cannot inject markup", () => {
    expect(markdownToHtml('<img src=x onerror="alert(1)"> & more')).toBe(
      "<p>&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; more</p>",
    )
  })

  it("formats inline styles and opens links safely in a new tab", () => {
    const html = markdownToHtml(
      "**Bold** and _italic_ with `code` and [docs](https://example.com/a?b=1)",
    )

    expect(html).toContain("<strong>Bold</strong>")
    expect(html).toContain("<em>italic</em>")
    expect(html).toContain("<code>code</code>")
    expect(html).toContain(
      '<a href="https://example.com/a?b=1" target="_blank" rel="noopener noreferrer">docs</a>',
    )
  })

  it("does not link non-http URLs", () => {
    expect(markdownToHtml("[run](javascript:alert(1))")).not.toContain("<a ")
  })

  it("groups bullet and numbered lines into lists between paragraphs", () => {
    expect(markdownToHtml("Intro\n\n- one\n- two\n\n1. first\n2. second\n\nOutro\nline")).toBe(
      "<p>Intro</p><ul><li>one</li><li>two</li></ul><ol><li>first</li><li>second</li></ol><p>Outro<br>line</p>",
    )
  })
})
