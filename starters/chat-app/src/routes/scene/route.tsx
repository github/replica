import { createRoute, lazyRouteComponent, notFound } from "@tanstack/react-router"

import { rootRoute as appParentRoute } from "@app/root-route"
import { findScene } from "@data/scenes"

const SceneRoutePage = lazyRouteComponent(() => import("./scene-route-page"), "SceneRoutePage")

export const sceneRoute = createRoute({
  getParentRoute: () => appParentRoute,
  path: "$platform/$sceneId",
  loader: ({ params }) => {
    const scene = findScene(params.platform, params.sceneId)
    if (!scene) throw notFound()
    return scene
  },
  component: SceneRoutePage,
})
