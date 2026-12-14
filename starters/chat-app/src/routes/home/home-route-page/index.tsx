import { Link } from "@tanstack/react-router"

import { scenes } from "@data/scenes"
import { platformLabels } from "@data/scenes/model"
import type { Platform } from "@data/scenes/model"

import { HomePage } from "../home-page"

const platforms = Object.keys(platformLabels) as Platform[]

export function HomeRoutePage() {
  const groups = platforms
    .map((platform) => ({
      platform,
      label: platformLabels[platform],
      scenes: scenes
        .filter((scene) => scene.platform === platform)
        .map((scene) => ({
          id: scene.id,
          title: scene.title,
          description: scene.description,
          link: (
            <Link to="/$platform/$sceneId" params={{ platform, sceneId: scene.id }}>
              {scene.title}
            </Link>
          ),
        })),
    }))
    .filter((group) => group.scenes.length > 0)

  return <HomePage groups={groups} />
}
