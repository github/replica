import { describe, expect, it } from "vitest"

import { reviewRoutesMatch } from "."

const mount = "/previews/github/42/7/"

function route(pathname: string, hash = "", search = "") {
  return { pathname, search, hash }
}

describe("reviewRoutesMatch()", () => {
  it("matches a local route with the same page inside a Build mount", () => {
    expect(reviewRoutesMatch(route("/"), route(mount), mount)).toBe(true)
    expect(reviewRoutesMatch(route("/"), route(mount.slice(0, -1)), mount)).toBe(true)
    expect(
      reviewRoutesMatch(route("/models/model-1"), route(`${mount}models/model-1`), mount),
    ).toBe(true)
    expect(reviewRoutesMatch(route("/", "#/models"), route(mount, "#/models"), mount)).toBe(true)
    expect(reviewRoutesMatch(route("/", "#/models"), route(mount, "#/agents"), mount)).toBe(false)
    expect(reviewRoutesMatch(route("/models"), route(`${mount}agents`), mount)).toBe(false)
    expect(reviewRoutesMatch(route("/", "", "?tab=1"), route(mount), mount)).toBe(false)
  })

  it("compares exact paths in a root-based preview", () => {
    expect(reviewRoutesMatch(route("/settings"), route("/settings"), "/")).toBe(true)
    expect(reviewRoutesMatch(route(`${mount}settings`), route("/settings"), "/")).toBe(false)
  })

  it("keeps routes from another Build's mount on that Build", () => {
    expect(reviewRoutesMatch(route("/previews/github/42/8/"), route(mount), mount)).toBe(false)
    expect(reviewRoutesMatch(route(`${mount}models`), route(`${mount}models`), mount)).toBe(true)
  })

  it("matches a mounted Hub route with the same page in a local preview", () => {
    expect(reviewRoutesMatch(route(mount), route("/"))).toBe(true)
    expect(reviewRoutesMatch(route(`${mount}models/model-1`), route("/models/model-1"))).toBe(true)
    expect(reviewRoutesMatch(route(mount, "#/models"), route("/", "#/models"))).toBe(true)
    expect(reviewRoutesMatch(route("/previews/github/42/7"), route("/"))).toBe(true)
    expect(reviewRoutesMatch(route(`${mount}models`), route("/agents"))).toBe(false)
    expect(reviewRoutesMatch(route("/previews/other/models"), route("/models"))).toBe(false)
  })
})
