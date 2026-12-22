import { describe, expect, it } from "vitest"

import { sceneOptions } from "@app/scene-navigation"
import controls from "../../../public/controls.replica.json"

import { compareScenePaths, scenes } from "./index"
import type { Scene } from "./model"
import { findSceneProblems } from "./validate"

describe("scene registry", () => {
  it("has no authoring mistakes", () => {
    expect(findSceneProblems(scenes)).toEqual([])
  })

  it("covers both platforms", () => {
    expect(new Set(scenes.map((scene) => scene.platform))).toEqual(new Set(["slack", "teams"]))
  })

  it("lists a scene before the variants that extend its name", () => {
    const paths = [
      "./slack/settings-modal.scene.ts",
      "./slack/settings.scene.ts",
      "./slack/settings-saved.scene.ts",
    ]

    expect([...paths].sort(compareScenePaths)).toEqual([
      "./slack/settings.scene.ts",
      "./slack/settings-modal.scene.ts",
      "./slack/settings-saved.scene.ts",
    ])
  })
})

describe("findSceneProblems()", () => {
  const base = {
    platform: "slack",
    id: "one",
    title: "One",
    chrome: { workspace: "Acme", conversation: { name: "general", kind: "channel" }, sidebar: [] },
    messages: [],
  } satisfies Scene

  it.each([
    ["duplicate ids", [base, base], "defined twice"],
    ["a bad id", [{ ...base, id: "Not A Slug" }], "hyphenated id"],
    ["a missing initial overlay", [{ ...base, initialOverlay: "nope" }], "not in its overlays"],
    [
      "a missing goTo target",
      [{ ...base, actions: { go: { goTo: "nope" } } }],
      "missing slack scene",
    ],
    [
      "a missing open target",
      [{ ...base, actions: { open: { open: "nope" } } }],
      "missing overlay",
    ],
  ] as [string, Scene[], string][])("reports %s", (_name, input, message) => {
    expect(findSceneProblems(input).join("\n")).toContain(message)
  })

  it("does not follow a goTo across platforms", () => {
    const other = { ...base, platform: "teams", id: "two" } satisfies Scene
    const crossing = { ...base, actions: { go: { goTo: "two" } } } satisfies Scene
    expect(findSceneProblems([crossing, other]).join("\n")).toContain("missing slack scene")
  })
})

describe("Controls scene selector", () => {
  it("lists every scene once, so the Controls panel can reach it", () => {
    const control = controls.sets[0].controls[0]

    expect(control.options).toEqual(sceneOptions())
    expect(control.options).toContain(control.default)
  })
})
