import { describe, expect, it } from "vitest"

import { validateSeatProposal } from "."

function page(body: string, head = "") {
  return `<!doctype html>
<html lang="en">
<head>
<style>.title { color: #111; }</style>
<script>function track() {}</script>${head}
</head>
<body>
${body}
</body>
</html>`
}

function onboardingPage() {
  return page(`<h1 class="title">Connect a repository</h1>
<p>Replica needs read access.</p>
<button type="button" aria-label="Continue setup">Continue</button>`)
}

describe("validateSeatProposal()", () => {
  it("refuses every edit from Product, even a harmless content change", () => {
    const result = validateSeatProposal({
      seat: "product",
      baselineHtml: onboardingPage(),
      edits: [{ find: "Connect a repository", replace: "Connect your repository" }],
    })

    expect(result.admitted).toBe(false)
    expect(result.admitted ? [] : result.violations.map((violation) => violation.code)).toEqual([
      "seat_cannot_propose",
    ])
  })

  it("admits Forge changes of every kind and returns the edited document", () => {
    const baselineHtml = onboardingPage()

    const result = validateSeatProposal({
      seat: "forge",
      baselineHtml,
      edits: [
        { find: "<p>Replica", replace: '<section><p class="lead" onclick="track()">Hub' },
        { find: "read access.</p>", replace: "read access.</p></section>" },
      ],
    })

    expect(result).toEqual({
      admitted: true,
      html: baselineHtml
        .replace("<p>Replica", '<section><p class="lead" onclick="track()">Hub')
        .replace("read access.</p>", "read access.</p></section>"),
      changeKinds: ["structure", "presentation", "content", "behavior"],
    })
  })

  it("admits a Loom class and stylesheet change as presentation only", () => {
    const result = validateSeatProposal({
      seat: "loom",
      baselineHtml: onboardingPage(),
      edits: [
        { find: ".title { color: #111; }", replace: ".title { color: #0969da; }" },
        {
          find: '<h1 class="title">',
          replace: '<h1 class="title title--large" style="margin: 0">',
        },
      ],
    })

    expect(result).toMatchObject({ admitted: true, changeKinds: ["presentation"] })
  })

  it("treats moving a class to a different element as a presentation change", () => {
    const result = validateSeatProposal({
      seat: "loom",
      baselineHtml: onboardingPage(),
      edits: [
        { find: '<h1 class="title">', replace: "<h1>" },
        { find: "<p>Replica", replace: '<p class="title">Replica' },
      ],
    })

    expect(result).toMatchObject({ admitted: true, changeKinds: ["presentation"] })
  })

  it("does not treat whitespace-only text reformatting as a content change", () => {
    const result = validateSeatProposal({
      seat: "loom",
      baselineHtml: onboardingPage(),
      edits: [
        {
          find: "<p>Replica needs read access.</p>",
          replace: '<p class="lead">\n  Replica   needs\n  read access.\n</p>',
        },
      ],
    })

    expect(result).toMatchObject({ admitted: true, changeKinds: ["presentation"] })
  })

  it("rejects Loom rewriting copy", () => {
    const result = validateSeatProposal({
      seat: "loom",
      baselineHtml: onboardingPage(),
      edits: [{ find: "Connect a repository", replace: "Connect your first repository" }],
    })

    expect(result).toMatchObject({
      admitted: false,
      changeKinds: ["content"],
      violations: [{ code: "change_outside_scope", changeKind: "content" }],
    })
  })

  it("rejects Loom swapping copy between elements even though the same text remains", () => {
    const result = validateSeatProposal({
      seat: "loom",
      baselineHtml: onboardingPage(),
      edits: [
        { find: "Connect a repository</h1>", replace: "Replica needs read access.</h1>" },
        { find: "<p>Replica needs read access.</p>", replace: "<p>Connect a repository</p>" },
      ],
    })

    expect(result).toMatchObject({
      admitted: false,
      violations: [{ code: "change_outside_scope", changeKind: "content" }],
    })
  })

  it("rejects Loom moving copy out of its element into the parent", () => {
    const result = validateSeatProposal({
      seat: "loom",
      baselineHtml: onboardingPage(),
      edits: [
        {
          find: '<h1 class="title">Connect a repository</h1>',
          replace: '<h1 class="title title--large"></h1>Connect a repository',
        },
      ],
    })

    expect(result).toMatchObject({
      admitted: false,
      violations: [{ code: "change_outside_scope", changeKind: "content" }],
    })
  })

  it("rejects Loom adding a wrapper element even with no other change", () => {
    const result = validateSeatProposal({
      seat: "loom",
      baselineHtml: onboardingPage(),
      edits: [
        { find: "<p>Replica", replace: '<div class="card"><p>Replica' },
        { find: "read access.</p>", replace: "read access.</p></div>" },
      ],
    })

    expect(result).toMatchObject({
      admitted: false,
      changeKinds: ["structure", "presentation"],
      violations: [{ code: "change_outside_scope", changeKind: "structure" }],
    })
  })

  it("rejects Loom changing a script, including one with an uppercase tag name", () => {
    const baselineHtml = page("<p>Ready</p>", "\n<SCRIPT>const step = 1</SCRIPT>")

    const result = validateSeatProposal({
      seat: "loom",
      baselineHtml,
      edits: [{ find: "const step = 1", replace: "const step = 2" }],
    })

    expect(result).toMatchObject({
      admitted: false,
      violations: [{ code: "change_outside_scope", changeKind: "behavior" }],
    })
  })

  it("reports one violation per out-of-scope kind and still lists every change kind", () => {
    const result = validateSeatProposal({
      seat: "loom",
      baselineHtml: onboardingPage(),
      edits: [
        { find: '<h1 class="title">Connect', replace: '<h1 class="hero" onclick="track()">Link' },
      ],
    })

    expect(result.changeKinds).toEqual(["presentation", "content", "behavior"])
    expect(result.admitted ? [] : result.violations).toEqual([
      expect.objectContaining({ code: "change_outside_scope", changeKind: "content" }),
      expect.objectContaining({ code: "change_outside_scope", changeKind: "behavior" }),
    ])
  })

  it("admits Echo rewriting visible text and announced copy attributes", () => {
    const result = validateSeatProposal({
      seat: "echo",
      baselineHtml: onboardingPage(),
      edits: [
        { find: "needs read access.", replace: "only reads your code." },
        { find: 'aria-label="Continue setup"', replace: 'aria-label="Go to permissions"' },
      ],
    })

    expect(result).toMatchObject({ admitted: true, changeKinds: ["content"] })
  })

  it("admits Echo adding an aria-label, which is announced copy", () => {
    const result = validateSeatProposal({
      seat: "echo",
      baselineHtml: onboardingPage(),
      edits: [{ find: "<p>Replica", replace: '<p aria-label="Permissions">Replica' }],
    })

    expect(result).toMatchObject({ admitted: true, changeKinds: ["content"] })
  })

  it("rejects Echo adding a non-copy attribute", () => {
    const result = validateSeatProposal({
      seat: "echo",
      baselineHtml: onboardingPage(),
      edits: [{ find: "<p>Replica", replace: "<p hidden>Replica" }],
    })

    expect(result).toMatchObject({
      admitted: false,
      violations: [{ code: "change_outside_scope", changeKind: "structure" }],
    })
  })

  it.each([
    ["lowercase", 'onclick="track()"'],
    ["uppercase", 'ONCLICK="track()"'],
  ])("rejects Echo adding a %s event handler", (_case, handler) => {
    const result = validateSeatProposal({
      seat: "echo",
      baselineHtml: onboardingPage(),
      edits: [{ find: '<button type="button"', replace: `<button type="button" ${handler}` }],
    })

    expect(result).toMatchObject({
      admitted: false,
      violations: [{ code: "change_outside_scope", changeKind: "behavior" }],
    })
  })

  it("rejects an edit set that leaves the artifact unchanged", () => {
    const result = validateSeatProposal({
      seat: "forge",
      baselineHtml: onboardingPage(),
      edits: [{ find: "Continue</button>", replace: "Continue</button>" }],
    })

    expect(result).toMatchObject({ admitted: false, violations: [{ code: "no_change" }] })
  })

  it("applies edits in order so a later edit can target text an earlier edit created", () => {
    const result = validateSeatProposal({
      seat: "echo",
      baselineHtml: onboardingPage(),
      edits: [
        { find: "Connect a repository", replace: "Connect your first repository" },
        { find: "your first", replace: "a first GitHub" },
      ],
    })

    expect(result.admitted && result.html).toContain(
      '<h1 class="title">Connect a first GitHub repository</h1>',
    )
  })

  it.each([
    ["an empty find", [{ find: "", replace: "x" }], "edit_not_found"],
    ["a find missing from the document", [{ find: "Disconnect", replace: "x" }], "edit_not_found"],
    [
      "a find that an earlier edit removed",
      [
        { find: "Connect a repository", replace: "Link a repository" },
        { find: "Connect", replace: "Attach" },
      ],
      "edit_not_found",
    ],
    ["a find that occurs twice", [{ find: "Replica", replace: "Hub" }], "edit_ambiguous"],
    [
      "a find that an earlier edit made ambiguous",
      [
        { find: "a repository", replace: "a repository or Connect later" },
        { find: "Connect", replace: "Link" },
      ],
      "edit_ambiguous",
    ],
  ])("rejects %s", (_case, edits, code) => {
    const baselineHtml = page(`<h1 class="title">Connect a repository</h1>
<p>Replica needs Replica access.</p>
<button type="button" aria-label="Continue setup">Continue</button>`)

    const result = validateSeatProposal({ seat: "forge", baselineHtml, edits })

    expect(result).toMatchObject({ admitted: false, violations: [{ code }] })
  })

  it("rejects a proposal against a baseline that is not a sealed document", () => {
    const result = validateSeatProposal({
      seat: "echo",
      baselineHtml: page('<img src="https://example.com/a.png" alt="Logo">'),
      edits: [{ find: 'alt="Logo"', replace: 'alt="Company logo"' }],
    })

    expect(result).toMatchObject({
      admitted: false,
      violations: [{ code: "document_external_reference" }],
    })
  })

  it.each([
    ["an external image", '<img src="https://evil.example/t.png">', "document_external_reference"],
    [
      "a protocol-relative image",
      '<img src="//evil.example/t.png">',
      "document_external_reference",
    ],
    ["a javascript: link", '<a href="javascript:alert(1)">Go</a>', "document_external_reference"],
    [
      "an uppercase external URL attribute",
      '<IMG SRC="https://evil.example/t.png">',
      "document_external_reference",
    ],
    [
      "an external srcset candidate",
      '<img src="data:image/png;base64,AA" srcset="https://evil.example/2x.png 2x">',
      "document_external_reference",
    ],
    [
      "a style attribute loading a protocol-relative url()",
      "<p style=\"background: url('//evil.example/t.png')\">Hi</p>",
      "document_external_reference",
    ],
    [
      "a style attribute url() hidden behind an HTML character reference",
      '<p style="background: url&#40;https://evil.example/t.png)">Hi</p>',
      "document_external_reference",
    ],
    [
      "a stylesheet url() hidden behind a CSS escape",
      "<style>p { background: \\75rl(https://evil.example/t.png) }</style>",
      "document_external_reference",
    ],
    ["an inline frame", '<iframe src="#"></iframe>', "document_forbidden_element"],
    ["an uppercase inline frame", '<IFRAME SRC="#"></IFRAME>', "document_forbidden_element"],
    [
      "a meta refresh redirect",
      '<meta http-equiv="Refresh" content="0; url=https://evil.example">',
      "document_forbidden_element",
    ],
    [
      "an external image hidden after an abruptly closed comment",
      '<!--><img src="https://evil.example/t.png"><!-- -->',
      "document_unparseable",
    ],
    [
      "an external image hidden after a --!> comment close",
      '<!-- note --!><img src="https://evil.example/t.png"><!-- -->',
      "document_unparseable",
    ],
  ])("rejects a Forge proposal that adds %s", (_case, markup, code) => {
    const result = validateSeatProposal({
      seat: "forge",
      baselineHtml: onboardingPage(),
      edits: [{ find: "<p>Replica", replace: `${markup}<p>Replica` }],
    })

    expect(result).toMatchObject({ admitted: false })
    expect(result.admitted ? [] : result.violations.map((violation) => violation.code)).toContain(
      code,
    )
  })

  it("rejects a stylesheet @import", () => {
    const result = validateSeatProposal({
      seat: "loom",
      baselineHtml: onboardingPage(),
      edits: [
        {
          find: ".title { color: #111; }",
          replace: '@import "https://evil.example/a.css"; .title { color: #111; }',
        },
      ],
    })

    expect(result).toMatchObject({
      admitted: false,
      violations: [{ code: "document_external_reference" }],
    })
  })

  it("rejects Loom hiding markup after a style end tag the browser honors", () => {
    const result = validateSeatProposal({
      seat: "loom",
      baselineHtml: onboardingPage(),
      edits: [
        {
          find: ".title { color: #111; }</style>",
          replace:
            '.title { color: #0969da; }</style/><img src="https://evil.example/t.png"><style>p {}</style>',
        },
      ],
    })

    expect(result).toMatchObject({ admitted: false })
  })

  it("admits embedded data images in URL attributes and CSS", () => {
    const result = validateSeatProposal({
      seat: "forge",
      baselineHtml: onboardingPage(),
      edits: [
        {
          find: "<p>Replica",
          replace:
            '<a href="#permissions"><img src="data:image/png;base64,AA" alt=""></a><p style="background: url(\'data:image/png;base64,AA\')">Replica',
        },
      ],
    })

    expect(result).toMatchObject({ admitted: true })
  })

  it("rejects a repeated attribute instead of guessing which value applies", () => {
    const result = validateSeatProposal({
      seat: "loom",
      baselineHtml: onboardingPage(),
      edits: [{ find: '<h1 class="title">', replace: '<h1 class="title" CLASS="hero">' }],
    })

    expect(result).toMatchObject({
      admitted: false,
      violations: [{ code: "document_unparseable" }],
    })
  })
})
