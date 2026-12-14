import type { SurfaceFor } from "../types"

/** Placeholder until the Teams surface lands. It lists the raw messages so scenes stay readable. */
export default function TeamsSurface({ scene }: SurfaceFor<"teams">) {
  return (
    <main>
      <h1>{scene.title}</h1>
      <pre>{JSON.stringify(scene.messages, null, 2)}</pre>
    </main>
  )
}
