import { expect, it } from "vitest"

import { prototypeResponseSchema } from "@application/hub/contracts"
import type { WorkspaceResponse } from "@application/hub/contracts/types"
import { productShareLinksData } from "."

it("links an inline-playback Build internally even when it can't have legacy public links", () => {
  const repository = { id: "2001", nameWithOwner: "example/repository", defaultBranch: "main" }
  const workspace: WorkspaceResponse = {
    viewer: { id: "123", login: "octocat", name: null, provider: "github", avatarUrl: null },
    repositories: [repository],
  }
  const build = {
    number: 2,
    repositoryId: repository.id,
    prototypeId: "1",
    state: "successful",
    commitSha: null,
    commitAuthorLogin: null,
    createdAt: "2026-12-20T12:00:00Z",
    startedAt: null,
    finishedAt: null,
    previewUrl: null,
    inlinePreviewUrl: "/api/private-preview/inline/2001/4001/00000000-0000-4000-8000-000000000002",
    desktopScreenshotUrl: null,
    narrowScreenshotUrl: null,
    failureSummary: null,
  }
  const resource = prototypeResponseSchema.parse({
    repository,
    prototype: {
      id: "1",
      repositoryId: repository.id,
      name: "Prototype",
      branchName: "prototype/welcome",
      authorLogin: null,
      canEdit: true,
      description: null,
      builds: [build],
    },
    selectedBuild: build,
  })

  const data = productShareLinksData(
    workspace,
    {
      resource,
      links: [],
      enabled: true,
      canManage: true,
      expirationOptions: ["seven_days"],
      backend: "legacy",
    },
    new URLSearchParams("build=2"),
    "https://hub.example.com",
  )

  expect(data.selectedBuild).toBeUndefined()
  expect(data.internalLink).toEqual({
    path: "/repositories/2001/prototypes/1?build=2",
    fullScreenAvailable: false,
  })
})
