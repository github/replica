import { describe, expect, it } from "vitest"

import { routeScreenshotCallout } from "./index"

describe("routeScreenshotCallout()", () => {
  it("uses a straight arrow when the label edge and target align", () => {
    const route = routeScreenshotCallout(
      { x: 100, y: 100, width: 120, height: 28 },
      { x: 10, y: 105, width: 40, height: 18 },
    )

    expect(route).toMatchObject({ direction: "left", turns: 0 })
    expect(route.path).toBe("M 100 114 L 58 114")
  })

  it("uses a straight arrow when the label and target only partly align", () => {
    const route = routeScreenshotCallout(
      { x: 100, y: 100, width: 120, height: 28 },
      { x: 10, y: 100, width: 40, height: 10 },
    )

    expect(route).toMatchObject({ direction: "left", turns: 0 })
    expect(route.path).toBe("M 100 110 L 58 110")
    expect(route.arrowhead.startsWith("M 50 110 ")).toBe(true)
  })

  it("uses one rounded elbow and a cardinal arrow for a diagonal target", () => {
    const route = routeScreenshotCallout(
      { x: 100, y: 100, width: 120, height: 28 },
      { x: 20, y: 20, width: 60, height: 40 },
    )

    expect(route).toMatchObject({ direction: "up", turns: 1 })
    expect(route.path).toContain("Q 80 100 80 90")
    expect(route.arrowhead.startsWith("M 80 60 ")).toBe(true)
  })

  it("keeps the final arrow segment axis-aligned and outside the target", () => {
    const route = routeScreenshotCallout(
      { x: 100, y: 100, width: 120, height: 28 },
      { x: 270, y: 200, width: 40, height: 30 },
    )

    expect(route).toMatchObject({ direction: "down", turns: 1 })
    expect(route.path.startsWith("M 160 128 ")).toBe(true)
    expect(route.arrowhead.startsWith("M 270 200 ")).toBe(true)
  })

  it("rejects a target inside the label", () => {
    expect(() =>
      routeScreenshotCallout(
        { x: 100, y: 100, width: 120, height: 28 },
        { x: 120, y: 110, width: 20, height: 20 },
      ),
    ).toThrow("The callout target cannot overlap its label.")
  })
})
