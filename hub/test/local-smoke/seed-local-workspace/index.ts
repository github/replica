import { randomUUID } from "node:crypto"
import { join } from "node:path"

import { createArtifactStorage } from "../../../server/domains/artifacts/create-artifact-storage"
import { prisma } from "../../../server/integrations/prisma"

export async function seedLocalWorkspace(
  root: string,
  artifactDirectory: string,
  { allowUnpinnedDirectory = false }: { allowUnpinnedDirectory?: boolean } = {},
) {
  const storage = await createArtifactStorage(
    { provider: "filesystem", directory: artifactDirectory },
    { allowUnpinnedDirectory },
  )
  const welcomeFiles = [
    {
      path: "dist/index.html",
      source:
        '<!doctype html><html lang="en"><title>Welcome prototype</title><main><h1>Welcome prototype</h1><p id="greeting"></p><label for="visitor-name">Visitor name</label><input id="visitor-name" value="Guest"></main><script src="/options.js"></script></html>',
    },
    {
      path: "dist/options.js",
      source: `let greeting = "From the app"
let writes = 0
const description = document.getElementById("greeting")
function render() {
  description.textContent = greeting + " (writes: " + writes + ")"
}
window.welcomeOptions = {
  read: () => greeting,
  write(value) {
    greeting = value
    writes++
    render()
  },
}
render()`,
    },
    {
      path: "dist/controls.replica.json",
      source: JSON.stringify({
        version: 1,
        scope: "welcome",
        controls: [
          {
            id: "greeting",
            label: "Greeting",
            type: "text",
            default: "Declared greeting",
            binding: {
              type: "api",
              object: "welcomeOptions",
              read: "read",
              write: "write",
              pollMs: 250,
              initial: "app",
            },
          },
          {
            id: "visitor-name",
            label: "Visitor name",
            type: "text",
            default: "Guest",
            binding: { type: "field", selector: "#visitor-name" },
          },
        ],
      }),
    },
  ]
  const savedWelcome = await Promise.all(
    welcomeFiles.map(async ({ path, source }, index) => {
      const storageKey = `welcome_smoke_${index}`
      const bytes = Buffer.from(source)
      const write = await storage.write(storageKey, bytes)
      if (write.status !== "ok") throw new Error(`Could not save the smoke Build: ${write.status}.`)
      return { kind: "dist" as const, path, storageKey, byteLength: bytes.byteLength }
    }),
  )

  const screenshotKey = "welcome_smoke_desktop"
  const screenshot = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4AWP4DwQACfsD/c8LaHIAAAAASUVORK5CYII=",
    "base64",
  )
  const screenshotWrite = await storage.write(screenshotKey, screenshot)
  if (screenshotWrite.status !== "ok") {
    throw new Error(`Could not save the smoke Build screenshot: ${screenshotWrite.status}.`)
  }

  const registeredAt = new Date("2026-01-01T00:00:00Z")
  const templateArtifacts = [
    { path: "dist/index.html", kind: "dist", value: "<h1>Default template</h1>" },
    { path: "dist/field-notes/index.html", kind: "dist", value: "<h1>Field notes template</h1>" },
    {
      path: "templates.json",
      kind: "manifest",
      value: JSON.stringify({
        version: 1,
        templates: [
          {
            id: "field-notes",
            name: "Field notes",
            category: "Collection",
            description: "A field guide for trails and notes.",
            path: "/field-notes/",
          },
        ],
      }),
    },
  ] as const
  const savedTemplates = await Promise.all(
    templateArtifacts.map(async ({ path, kind, value }, index) => {
      const storageKey = `smoke_template_${index}`
      const artifact = Buffer.from(value)
      const result = await storage.write(storageKey, artifact)
      if (result.status !== "ok")
        throw new Error(`Could not save template artifact: ${result.status}.`)
      return { kind, path, storageKey, byteLength: artifact.byteLength }
    }),
  )
  await prisma.repository.create({
    data: {
      nameWithOwner: "local/validation",
      defaultBranch: "main",
      localPath: join(root, "validation"),
      prototypes: {
        create: [
          {
            id: randomUUID(),
            branchName: "main",
            replica: true,
            builds: {
              create: [
                {
                  id: randomUUID(),
                  number: 1,
                  state: "successful",
                  startedAt: registeredAt,
                  finishedAt: registeredAt,
                  artifacts: { create: savedTemplates },
                },
                {
                  id: randomUUID(),
                  number: 2,
                  state: "failed",
                  startedAt: new Date("2026-01-02T00:00:00Z"),
                  finishedAt: new Date("2026-01-02T00:00:00Z"),
                },
              ],
            },
          },
          {
            id: randomUUID(),
            branchName: "prototype/welcome",
            name: "Welcome",
            registeredAt,
            builds: {
              create: {
                id: randomUUID(),
                number: 1,
                state: "successful",
                startedAt: registeredAt,
                finishedAt: registeredAt,
                artifacts: {
                  create: [
                    ...savedWelcome,
                    {
                      kind: "screenshot",
                      path: "screenshots/desktop.png",
                      storageKey: screenshotKey,
                      byteLength: screenshot.byteLength,
                    },
                  ],
                },
              },
            },
          },
          { id: randomUUID(), branchName: "prototype/no-build", name: "No Build", registeredAt },
          { id: randomUUID(), branchName: "prototype/listing-draft" },
          ...Array.from({ length: 20 }, (_, index) => ({
            id: randomUUID(),
            branchName: `prototype/listing-example-${index + 1}`,
            name: `Listing example ${index + 1}`,
            registeredAt: new Date("2025-12-31T00:00:00Z"),
          })),
        ],
      },
    },
  })
}
