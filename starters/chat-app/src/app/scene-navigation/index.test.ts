import { createMemoryHistory } from "@tanstack/history"
import { describe, expect, it } from "vitest"

import { createAppRouter } from "../router"
import { createSceneNavigation, galleryLabel, sceneOptions } from "./index"

async function setup(path: string) {
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }))
  await router.load()
  return { router, navigation: createSceneNavigation(router) }
}

describe("createSceneNavigation()", () => {
  it("reads the scene that is open and falls back to the gallery elsewhere", async () => {
    const slack = await setup("/slack/welcome")
    expect(slack.navigation.readScene()).toBe("Slack: App message with a modal")

    for (const path of ["/", "/missing"]) {
      expect((await setup(path)).navigation.readScene()).toBe(galleryLabel)
    }
  })

  it("navigates to a chosen scene and back to the gallery", async () => {
    const { router, navigation } = await setup("/")

    await navigation.writeScene("Microsoft Teams: App card with a dialog")
    expect(router.state.location.pathname).toBe("/teams/welcome")

    await navigation.writeScene(galleryLabel)
    expect(router.state.location.pathname).toBe("/")
  })

  it("does nothing when the scene is already open", async () => {
    const { router, navigation } = await setup("/slack/welcome")
    const before = router.history.length

    await navigation.writeScene("Slack: App message with a modal")
    expect(router.history.length).toBe(before)
  })

  it("rejects a label that is not a scene", async () => {
    const { navigation } = await setup("/")
    await expect(navigation.writeScene("Discord: Welcome")).rejects.toThrow("no scene called")
  })

  it("notifies when navigation settles and stops after cleanup", async () => {
    const { navigation } = await setup("/")
    let calls = 0
    const stop = navigation.subscribeScene(() => (calls += 1))

    await navigation.writeScene(sceneOptions()[1])
    expect(calls).toBeGreaterThan(0)

    stop()
    const settled = calls
    await navigation.writeScene(galleryLabel)
    expect(calls).toBe(settled)
  })
})
