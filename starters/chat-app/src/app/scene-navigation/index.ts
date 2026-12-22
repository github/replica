import type { AnyRouter } from "@tanstack/react-router"

import { scenes, sceneHref, sceneLabel } from "@data/scenes"

export const galleryLabel = "Scene gallery"

export interface SceneNavigation {
  readScene(): string
  writeScene(label: string): Promise<void> | void
  subscribeScene(notify: () => void): () => void
}

declare global {
  interface Window {
    sceneNavigation?: SceneNavigation
  }
}

/** Options for the Replica Controls scene selector. `public/controls.replica.json` must list them. */
export function sceneOptions() {
  return [galleryLabel, ...scenes.map(sceneLabel)]
}

export function createSceneNavigation(router: AnyRouter): SceneNavigation {
  return {
    readScene() {
      const scene = scenes.find((item) => sceneHref(item) === router.state.location.pathname)
      return scene ? sceneLabel(scene) : galleryLabel
    },
    async writeScene(label) {
      const scene = scenes.find((item) => sceneLabel(item) === label)
      if (!scene && label !== galleryLabel) throw new Error(`There is no scene called "${label}".`)
      const href = scene ? sceneHref(scene) : "/"
      if (router.state.location.pathname === href) return
      await router.navigate({ href })
    },
    subscribeScene(notify) {
      return router.subscribe("onResolved", notify)
    },
  }
}

/** Exposes the scene selector API that the Controls panel binds to. Call once at startup. */
export function registerSceneNavigation(router: AnyRouter, target: Window = window) {
  target.sceneNavigation = createSceneNavigation(router)
}
