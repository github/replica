import { describe, expect, it } from "vitest"

import { getSelectedAnchorPoint } from "."

const selection = {
  schemaVersion: 1,
  route: { pathname: "/settings", search: "", hash: "" },
  rect: { x: 90, y: 120, width: 40, height: 20 },
  viewport: { width: 450, height: 300, scrollX: 30, scrollY: 40 },
} as const

describe("getSelectedAnchorPoint()", () => {
  it("places the composer at the point selected in a scrolled element", () => {
    expect(
      getSelectedAnchorPoint({
        ...selection,
        kind: "element",
        tagName: "button",
        selector: "#save",
        accessibleName: "Save",
        selectedText: "",
        elementOffset: { x: 0.25, y: 0.75 },
      }),
    ).toEqual({ x: 70, y: 95 })
  })

  it("places the composer at the nearest stroke point in a scrolled region", () => {
    expect(
      getSelectedAnchorPoint({
        ...selection,
        kind: "area",
        elements: [],
        path: [
          { x: 0, y: 0.5 },
          { x: 0.75, y: 0.5 },
          { x: 1, y: 1 },
        ],
      }),
    ).toEqual({ x: 90, y: 90 })
  })
})
