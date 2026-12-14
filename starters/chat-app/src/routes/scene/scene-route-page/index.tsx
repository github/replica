import { useNavigate } from "@tanstack/react-router"

import { ScenePage } from "../scene-page"
import { sceneRoute } from "../route"

export function SceneRoutePage() {
  const scene = sceneRoute.useLoaderData()
  const navigate = useNavigate()

  return (
    <ScenePage
      key={`${scene.platform}/${scene.id}`}
      scene={scene}
      onGoTo={(id) =>
        void navigate({
          to: "/$platform/$sceneId",
          params: { platform: scene.platform, sceneId: id },
        })
      }
    />
  )
}
