import type { ReactNode } from "react"
import { Links, Meta, Outlet, Scripts, ScrollRestoration, useRouteError } from "react-router"
import monaSansFont from "@primer/react-brand/fonts/MonaSansVF-wdth-wght-opsz.woff2?url"

import { HubThemeProvider } from "@components/hub-theme-provider"

import type { Route } from "./+types/root"
import { HubNavigation } from "./hub-navigation"
import { preloadRouteStyles } from "./preload-route-styles"
import { RouteFeedback } from "./route-feedback"
import { RouteErrorFeedback } from "./route-error-feedback"

import "@/tokens/base.css"
import "./styles.css"

export const clientMiddleware: Route.ClientMiddlewareFunction[] = [
  async ({ request }, next) => {
    const styles = preloadRouteStyles(new URL(request.url).pathname)
    await next()
    await styles
  },
]

export function meta() {
  return [{ title: "Replica Hub" }]
}

export function links() {
  return [
    {
      rel: "preload",
      href: monaSansFont,
      as: "font",
      type: "font/woff2",
      crossOrigin: "anonymous",
    },
  ]
}

export function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-color-mode="auto" data-light-theme="light" data-dark-theme="dark">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="icon" href="/icon.svg?v=2" type="image/svg+xml" />
        <Meta />
        <Links />
      </head>
      <body>
        <HubThemeProvider>
          <div className="hub-app-frame">
            <div id="app">{children}</div>
          </div>
        </HubThemeProvider>
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  )
}

export function HydrateFallback() {
  return (
    <RouteFeedback kind="loading" heading="Loading Hub" description="Loading your workspace." />
  )
}

export function ErrorBoundary() {
  const error: unknown = useRouteError()
  return (
    <HubNavigation>
      <RouteErrorFeedback error={error} />
    </HubNavigation>
  )
}

export default function HubRoot() {
  return (
    <HubNavigation>
      <div className="hub-route-outlet">
        <Outlet />
      </div>
    </HubNavigation>
  )
}
