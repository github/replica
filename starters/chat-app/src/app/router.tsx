import { createRoute, createRouter } from "@tanstack/react-router"

import { sceneRoute } from "@routes/scene/route"
import { HomeRoutePage } from "@routes/home/home-route-page"

import { rootRoute } from "./root-route"
import { createPrototypeHistory } from "./create-prototype-history"

export const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: HomeRoutePage,
})

const routeTree = rootRoute.addChildren([homeRoute, sceneRoute])

export function createAppRouter(history = createPrototypeHistory()) {
  return createRouter({
    routeTree,
    history,
    defaultPreload: "intent",
  })
}

export const router = createAppRouter()

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router
  }
}
