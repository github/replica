import type { Scene } from "@data/scenes/model"

export interface ScenePageProps {
  scene: Scene
  /** Called with a scene id on the same platform. */
  onGoTo(sceneId: string): void
}
