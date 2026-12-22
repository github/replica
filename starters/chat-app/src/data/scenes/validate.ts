import type { Scene } from "./model"

const slug = /^[a-z0-9]+(-[a-z0-9]+)*$/

/** Returns one sentence per mistake, so an author or agent can fix them without reading code. */
export function findSceneProblems(scenes: readonly Scene[]) {
  const problems: string[] = []
  const known = new Set<string>()

  for (const scene of scenes) {
    const key = `${scene.platform}/${scene.id}`
    if (known.has(key)) problems.push(`${key} is defined twice. Scene ids are unique per platform.`)
    known.add(key)
    if (!slug.test(scene.id)) problems.push(`${key} needs a lowercase, hyphenated id.`)

    const messageIds = scene.messages.map((message) => message.id)
    if (new Set(messageIds).size !== messageIds.length) {
      problems.push(`${key} repeats a message id.`)
    }

    const overlays = scene.overlays ?? {}
    if (scene.initialOverlay && !(scene.initialOverlay in overlays)) {
      problems.push(`${key} opens "${scene.initialOverlay}", which is not in its overlays.`)
    }

    for (const [actionId, action] of Object.entries(scene.actions ?? {})) {
      if (
        "goTo" in action &&
        !scenes.some((s) => s.platform === scene.platform && s.id === action.goTo)
      ) {
        problems.push(
          `${key} action "${actionId}" goes to missing ${scene.platform} scene "${action.goTo}".`,
        )
      }
      if ("open" in action && !(action.open in overlays)) {
        problems.push(`${key} action "${actionId}" opens missing overlay "${action.open}".`)
      }
    }
  }

  return problems
}
