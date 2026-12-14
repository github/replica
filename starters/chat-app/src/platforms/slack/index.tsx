import type { SurfaceFor } from "../types"

/** Placeholder until the Slack surface lands. It lists the raw messages so scenes stay readable. */
export default function SlackSurface({ scene }: SurfaceFor<"slack">) {
  return (
    <main>
      <h1>{scene.title}</h1>
      <pre>{JSON.stringify(scene.messages, null, 2)}</pre>
    </main>
  )
}
