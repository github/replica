import { describe, expect, it } from "vitest"

import { isPreviewNavigationRoute } from "."

const mount = "/previews/github/2001/4001/"

function route(pathname: string, search = "", hash = "") {
  return { pathname, search, hash }
}

describe("isPreviewNavigationRoute()", () => {
  it("allows a page of this Build and rejects anything that leaves it", () => {
    expect(isPreviewNavigationRoute(route(`${mount}checkout`, "?step=2", "#total"), mount)).toBe(
      true,
    )
    expect(isPreviewNavigationRoute(route(mount.slice(0, -1)), mount)).toBe(true)
    expect(isPreviewNavigationRoute(route("/checkout"))).toBe(true)

    for (const unsafe of [
      route("/previews/github/2001/4002/checkout"),
      route(`${mount}../4002/`),
      route(`${mount}%2e%2e/4002/`),
      route("/checkout"),
      route("//evil.example/"),
      route("/\\evil.example/"),
      route(`${mount}a\u0000b`),
      route("/__replica/bridge/v3.js"),
      route("https://evil.example/"),
      route(`${mount}checkout`, "step=2"),
    ])
      expect(isPreviewNavigationRoute(unsafe, mount), JSON.stringify(unsafe)).toBe(false)
    expect(isPreviewNavigationRoute(route("//evil.example/"))).toBe(false)
    expect(isPreviewNavigationRoute(route("/__replica/begin/1/1"))).toBe(false)
  })
})
