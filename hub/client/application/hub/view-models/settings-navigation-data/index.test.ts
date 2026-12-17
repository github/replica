import { describe, expect, it } from "vitest"

import type { WorkspaceResponse } from "@application/hub/contracts/types"
import { workspaceNavigation } from "@application/hub/view-models/workspace-navigation"

import { settingsNavigationData } from "."

const repositoryId = "11111111-1111-4111-8111-111111111111"

function workspace({
  administerHub,
  administerRepository,
}: {
  administerHub: boolean
  administerRepository: boolean
}): WorkspaceResponse {
  return {
    viewer: { id: "viewer", login: "octocat", name: "The Octocat", avatarUrl: null },
    repositories: [
      {
        id: repositoryId,
        nameWithOwner: "team/alpha",
        defaultBranch: "main",
        capabilities: { reviewPrototypes: true, manageSharing: false, administerRepository },
      },
    ],
    publicSharingSettingsAvailable: true,
    capabilities: {
      createPrototypes: false,
      reviewPrototypes: false,
      manageSharing: false,
      administerHub,
    },
  }
}

function destinations(access: { administerHub: boolean; administerRepository: boolean }) {
  const { groups } = settingsNavigationData(
    workspaceNavigation(workspace(access), repositoryId),
    null,
    "list",
  )
  return groups.map(({ label, items }) => ({
    label,
    items: items.map(({ label, path, opensPage }) => ({ label, path, opensPage })),
  }))
}

const personal = {
  label: "Personal",
  items: [
    { label: "Appearance", path: `/settings/appearance?repositoryId=${repositoryId}` },
    { label: "Canvas connections", path: `/canvas/connections?repositoryId=${repositoryId}` },
  ],
}

describe("settingsNavigationData()", () => {
  it("lists every Hub administration destination for a Hub administrator", () => {
    expect(destinations({ administerHub: true, administerRepository: false })).toEqual([
      personal,
      {
        label: "Administration",
        items: [
          {
            label: "Hub administrators",
            path: `/settings/administrators?repositoryId=${repositoryId}`,
          },
          { label: "Public sharing", path: `/settings/sharing?repositoryId=${repositoryId}` },
          {
            label: "End all Hub sessions",
            path: `/settings/sessions?repositoryId=${repositoryId}`,
          },
          { label: "Copilot connection", path: `/settings/copilot?repositoryId=${repositoryId}` },
          { label: "GitHub App", path: "/settings/github/setup", opensPage: true },
          {
            label: "Security audit",
            path: `/settings/audit?scope=hub&repositoryId=${repositoryId}`,
            opensPage: true,
          },
        ],
      },
    ])
  })

  it("does not infer Hub administration from repository audit permission", () => {
    expect(destinations({ administerHub: false, administerRepository: true })).toEqual([
      personal,
      {
        label: "Repository",
        items: [
          {
            label: "Branch exclusions",
            path: `/settings/branches?repositoryId=${repositoryId}`,
          },
        ],
      },
      {
        label: "Administration",
        items: [
          {
            label: "Security audit",
            path: `/settings/audit?scope=repository&repositoryId=${repositoryId}`,
            opensPage: true,
          },
        ],
      },
    ])
  })

  it("omits Administration for a member without administration permissions", () => {
    expect(destinations({ administerHub: false, administerRepository: false })).toEqual([personal])
  })

  it("does not offer GitHub branch settings for local repositories", () => {
    const data = workspace({ administerHub: true, administerRepository: true })
    data.repositories[0]!.capabilities!.local = true
    const navigation = workspaceNavigation(data, repositoryId)

    const { groups } = settingsNavigationData(navigation, null, "list")

    expect(groups.flatMap(({ items }) => items).some(({ section }) => section === "branches")).toBe(
      false,
    )
  })

  it("returns to the section list in the current repository context", () => {
    const navigation = workspaceNavigation(
      workspace({ administerHub: false, administerRepository: false }),
      repositoryId,
    )

    expect(settingsNavigationData(navigation, "appearance", "section").backPath).toBe(
      `/settings?repositoryId=${repositoryId}`,
    )
  })
})
