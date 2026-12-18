// @vitest-environment jsdom
import { describe, expect, it } from "vitest"

import { readCursorShape } from "./index"

function render(html: string) {
  document.body.innerHTML = html
  const target = document.querySelector("[data-target]")
  if (!target) throw new Error("The fixture needs a target.")
  return target
}

describe("readCursorShape()", () => {
  it.each([
    ["a button", "<button data-target>Save</button>"],
    ["a link", '<a href="/next" data-target>Next</a>'],
    ["text inside a button", "<button><span data-target>Save</span></button>"],
    ["an ARIA option", '<div role="option" data-target>Field notes</div>'],
    ["a checkbox", '<input type="checkbox" data-target>'],
    ["an element styled as clickable", '<div style="cursor: pointer" data-target></div>'],
  ])("uses the pointer over %s", (_, html) => {
    expect(readCursorShape(render(html))).toBe("pointer")
  })

  it.each([
    ["a text input", "<input data-target>"],
    ["a search input", '<input type="search" data-target>'],
    ["a text area", "<textarea data-target></textarea>"],
    ["an editable region", '<div contenteditable="true" data-target></div>'],
    ["plain text", "<p data-target>Recent walks</p>"],
    [
      "text nested inside inline elements",
      "<p data-target><span><strong>Recent walks</strong></span></p>",
    ],
    ["an element styled with a text cursor", '<div style="cursor: text" data-target></div>'],
  ])("uses the text cursor over %s", (_, html) => {
    expect(readCursorShape(render(html))).toBe("text")
  })

  it.each([
    ["an empty container", "<div data-target></div>"],
    ["an anchor without a destination", "<a data-target></a>"],
    ["text that cannot be selected", '<p style="user-select: none" data-target>Label</p>'],
    ["text styled with an arrow", '<p style="cursor: default" data-target>Label</p>'],
  ])("keeps the arrow over %s", (_, html) => {
    expect(readCursorShape(render(html))).toBe("default")
  })

  it.each([
    ["a draggable element", '<div draggable="true" data-target>Card</div>'],
    ["an element styled as grabbable", '<div style="cursor: grab" data-target></div>'],
  ])("uses the open hand over %s", (_, html) => {
    expect(readCursorShape(render(html))).toBe("grab")
  })

  it("uses the hand over a button even though browsers style buttons with an arrow", () => {
    expect(
      readCursorShape(render('<button style="cursor: default" data-target>Save</button>')),
    ).toBe("pointer")
  })

  it("uses the closed hand while an element is styled as being dragged", () => {
    expect(readCursorShape(render('<div style="cursor: grabbing" data-target></div>'))).toBe(
      "grabbing",
    )
  })

  it("uses the arrow after the hovered element is removed", () => {
    const target = render('<div style="cursor: grabbing" data-target></div>')
    target.remove()
    expect(readCursorShape(target)).toBe("default")
  })

  it.each([
    ["a disabled button", '<button disabled style="cursor: default" data-target>Save</button>'],
    ["text inside a disabled button", "<button disabled><span data-target>Save</span></button>"],
    [
      "a disabled text input styled with a text cursor",
      '<input disabled style="cursor: text" data-target>',
    ],
    ["an ARIA-disabled link", '<a href="/next" aria-disabled="true" data-target>Next</a>'],
    ["an element styled as unavailable", '<div style="cursor: not-allowed" data-target></div>'],
  ])("uses the not-allowed cursor over %s", (_, html) => {
    expect(readCursorShape(render(html))).toBe("not-allowed")
  })
})
