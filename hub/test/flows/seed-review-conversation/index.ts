import { readFile } from "node:fs/promises"

import { createArtifactStorage } from "../../../server/domains/artifacts/create-artifact-storage"
import { prisma } from "../../../server/integrations/prisma"

export async function seedReviewConversation(body: string, artifactDirectory: string) {
  const identity = await prisma.externalIdentity.findUniqueOrThrow({
    where: {
      provider_issuer_subject: {
        provider: "local",
        issuer: "local",
        subject: "local-developer",
      },
    },
  })
  const build = await prisma.build.findFirstOrThrow({
    where: {
      number: 1,
      state: "successful",
      prototype: {
        branchName: "prototype/welcome",
        repository: { nameWithOwner: "local/validation" },
      },
    },
    include: { prototype: true },
  })
  const storage = await createArtifactStorage(
    { provider: "filesystem", directory: artifactDirectory },
    { allowUnpinnedDirectory: true },
  )
  const preview = await readFile(new URL("./preview.html", import.meta.url))
  const storageKey = "review_journal_page"
  const saved = await storage.write(storageKey, preview)
  if (saved.status !== "ok") {
    throw new Error(`Could not save the review preview: ${saved.status}.`)
  }
  await prisma.build.update({
    where: { id: build.id },
    data: {
      artifacts: {
        deleteMany: { kind: "dist" },
        create: {
          kind: "dist",
          path: "dist/index.html",
          storageKey,
          byteLength: preview.byteLength,
        },
      },
    },
  })
  const thread = await prisma.reviewThread.create({
    data: {
      repositoryId: build.prototype.repositoryId,
      prototypeId: build.prototypeId,
      buildId: build.id,
      anchor: {
        schemaVersion: 1,
        kind: "element",
        route: { pathname: "/", search: "", hash: "" },
        selector: "h1",
        accessibleName: "Your trail journal",
        tagName: "h1",
        selectedText: "",
        rect: { x: 48, y: 110, width: 600, height: 58 },
        viewport: { width: 1280, height: 720, scrollX: 0, scrollY: 0 },
        elementOffset: { x: 0.5, y: 0.5 },
      },
      comments: {
        create: {
          authorId: identity.userId,
          authorLogin: "local-developer",
          authorName: "Local developer",
          body,
        },
      },
    },
    include: { comments: true },
  })
  const root = thread.comments[0]
  if (!root) throw new Error("The review fixture did not create its root comment.")
  const path = `/repositories/${thread.repositoryId}/prototypes/${thread.prototypeId}`
  const query = new URLSearchParams({
    build: String(build.number),
    route: "/",
    comment: String(root.publicId),
  })
  return { path, conversationPath: `${path}?${query}` }
}
