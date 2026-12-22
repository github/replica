import { platformLabels } from "./model"
import type { Platform, Scene } from "./model"

const modules = import.meta.glob<Scene>("./*/*.scene.ts", { eager: true, import: "default" })

/**
 * Orders scene paths without their `.scene.ts` suffix, because `-` sorts before `.`. With the suffix,
 * `settings-modal.scene.ts` would come before `settings.scene.ts`; without it a scene precedes its variants.
 */
export function compareScenePaths(first: string, second: string) {
  const bare = (path: string) => path.replace(/\.scene\.ts$/, "")
  return bare(first).localeCompare(bare(second))
}

/** Every `<platform>/<name>.scene.ts` file in this folder, ordered by path. */
export const scenes: readonly Scene[] = Object.entries(modules)
  .sort(([first], [second]) => compareScenePaths(first, second))
  .map(([, scene]) => scene)

export function findScene(platform: string, id: string) {
  return scenes.find((scene) => scene.platform === platform && scene.id === id)
}

export function isPlatform(value: string): value is Platform {
  return value in platformLabels
}

export function sceneHref(scene: Pick<Scene, "platform" | "id">) {
  return `/${scene.platform}/${scene.id}`
}

export function sceneLabel(scene: Pick<Scene, "platform" | "title">) {
  return `${platformLabels[scene.platform]}: ${scene.title}`
}
