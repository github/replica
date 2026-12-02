import { expect, it } from "vitest"

import { buildHistoryResponseSchema } from "@application/hub/contracts"
import type { WorkspaceResponse } from "@application/hub/contracts/types"
import { buildHistoryData } from "."

it("offers full-screen copied links only for Builds with a full-screen preview", () => {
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
  const legacy = { ...build, number: 1, previewUrl: "https://build-1.example.test/" }
  const response = buildHistoryResponseSchema.parse({
    repository,
    prototype: {
      id: "1",
      repositoryId: repository.id,
      name: "Prototype",
      branchName: "prototype/welcome",
      authorLogin: null,
      canEdit: true,
      description: null,
      builds: [build, legacy],
    },
    builds: [build, legacy],
    pagination: { page: 1, pageCount: 1, pageSize: 25, totalCount: 2 },
  })

  expect(
    buildHistoryData(workspace, response, new URLSearchParams()).builds.map(
      ({ number, fullScreenAvailable }) => [number, fullScreenAvailable],
    ),
  ).toEqual([
    [2, false],
    [1, true],
  ])
})
