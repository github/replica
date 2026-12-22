import type { Platform, Scene } from "@data/scenes/model"

/** What a platform surface receives from the scene page. */
export interface SurfaceProps<S extends Scene = Scene> {
  scene: S
  /** The key of the open modal or dialog in `scene.overlays`. */
  overlayId?: string
  /** A short confirmation to show, such as "Task created". */
  toast?: string
  /**
   * Call with the Slack `action_id` or the Teams action `id`. A Slack modal's submit button
   * reports `submit`. The scene's `actions` decide what happens next.
   */
  onAction(actionId: string): void
  onCloseOverlay(): void
}

export type SurfaceFor<P extends Platform> = SurfaceProps<Extract<Scene, { platform: P }>>
