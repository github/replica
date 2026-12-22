import type { Page } from "playwright"

import type { PrototypeState } from "../../client/utils/prototype-canvas/types"

/** Replaces only the GitHub-derived read status; the checkout and all mutations stay real. */
export async function simulateUnpublishedCanvas(page: Page, url: string) {
  const origin = new URL(url).origin
  await page.route(
    (url) => url.origin === origin && ["/api/state", "/api/refresh"].includes(url.pathname),
    async (route) => {
      const response = await route.fetch()
      if (!response.ok()) return route.fulfill({ response })
      const state = (await response.json()) as PrototypeState
      const { branch, repository, commitSha } = state.stats
      await route.fulfill({
        response,
        json: {
          ...state,
          stats: {
            ...state.stats,
            replicaWorkflowExists: true,
            remoteBranch: {
              state: "absent",
              branch,
              repository,
              commitSha,
              remoteSha: null,
            },
          },
        },
      })
    },
  )

  await page.route(
    (url) =>
      url.origin === origin &&
      ["/api/hub/status", "/api/hub/open", "/api/hub/activity"].includes(url.pathname),
    (route) =>
      route.fulfill({
        json: { state: "undiscovered", repository: "github/replica", branch: "prototype" },
      }),
  )
}
