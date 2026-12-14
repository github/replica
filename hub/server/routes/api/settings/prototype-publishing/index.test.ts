import { createHash, randomUUID } from "node:crypto"
import { once } from "node:events"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { describe, expect, it, onTestFinished, vi } from "vitest"

import { createApp } from "../../../../create-app"
import { createLogger } from "../../../../integrations/pino/create-logger"
import type { AuthenticationRouteDependencies } from "../../auth/types"
import type { WorkspaceProductRouteDependencies } from "../../product/types"

const origin = "https://hub.example.com"
const repositoryId = randomUUID()
const member = {
  membershipId: randomUUID(),
  userId: randomUUID(),
  provider: "github",
  sessionProvider: "github",
  login: "mona",
  name: "Mona Lisa",
  role: "MEMBER" as const,
}
const administrator = { ...member, role: "ADMINISTRATOR" as const }

async function serve(
  viewer: typeof member | typeof administrator,
  { available = true }: { available?: boolean } = {},
) {
  const publishing = {
    available,
    list: vi.fn().mockResolvedValue([
      {
        id: repositoryId,
        githubRepositoryId: "901",
        nameWithOwner: "github/prototype",
        enabled: true,
        lastPublishedAt: new Date("2026-12-03T10:00:00.000Z"),
      },
    ]),
    change: vi
      .fn<NonNullable<WorkspaceProductRouteDependencies["privatePreviewPublishing"]>["change"]>()
      .mockResolvedValue("saved"),
  }
  const authentication: AuthenticationRouteDependencies = {
    currentSession: { restore: vi.fn().mockResolvedValue(viewer) },
    signOut: { applicationOrigin: origin, secureCookie: true, end: vi.fn() },
  }
  const product: WorkspaceProductRouteDependencies = {
    privatePreviewPublishing: publishing,
    isRepositoryVisible: vi.fn(),
    listRepositories: vi.fn(),
    findRepositoryIndex: vi.fn(),
    findRepositoryAuthors: vi.fn(),
    editPrototypeMetadata: vi.fn(),
    readPrototypeWithIntroduction: vi.fn(),
    findPrototypeDetail: vi.fn(),
    findBuildPreviewTarget: vi.fn(),
  }
  const server = createServer(
    createApp({ authentication, product, logger: createLogger({ level: "silent" }) }),
  )
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  onTestFinished(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
        server.closeAllConnections()
      }),
  )
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/settings/prototype-publishing`
  const cookie = "__Host-hub_session=hosted-session"
  return {
    publishing,
    list: () => fetch(base, { headers: { cookie } }),
    change: (body: unknown, headers: Record<string, string> = { origin }) =>
      fetch(`${base}/${repositoryId}`, {
        method: "PATCH",
        headers: { cookie, "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      }),
  }
}

describe("prototype publishing settings API", () => {
  it("hides repositories and refuses changes for members", async () => {
    const { publishing, list, change } = await serve(member)

    const listed = await list()
    expect(await listed.json()).toEqual({
      canAdminister: false,
      available: false,
      repositories: [],
    })
    expect((await change({ enabled: true })).status).toBe(403)
    expect(publishing.list).not.toHaveBeenCalled()
    expect(publishing.change).not.toHaveBeenCalled()
  })

  it("lists repositories and saves an administrator's switch only from Hub's origin", async () => {
    const { publishing, list, change } = await serve(administrator)

    expect(await (await list()).json()).toEqual({
      canAdminister: true,
      available: true,
      repositories: [
        {
          id: repositoryId,
          nameWithOwner: "github/prototype",
          enabled: true,
          lastPublishedAt: "2026-12-03T10:00:00.000Z",
        },
      ],
    })
    expect((await change({ enabled: false }, { origin: "https://evil.example" })).status).toBe(403)
    expect((await change({ enabled: "off" })).status).toBe(422)
    expect(publishing.change).not.toHaveBeenCalled()

    const saved = await change({ enabled: false })
    expect(saved.status).toBe(200)
    expect(publishing.change).toHaveBeenCalledExactlyOnceWith({
      repositoryId,
      enabled: false,
      actorMembershipId: administrator.membershipId,
      sessionDigest: createHash("sha256").update("hosted-session").digest("hex"),
    })

    publishing.change.mockResolvedValueOnce("not_found")
    expect((await change({ enabled: true })).status).toBe(404)
    // The change rechecks the session under lock; a demotion during the request is refused.
    publishing.change.mockResolvedValueOnce("forbidden")
    expect((await change({ enabled: true })).status).toBe(403)
  })

  it("refuses changes when this Hub does not publish to the private prototype service", async () => {
    const { publishing, list, change } = await serve(administrator, { available: false })

    expect(await (await list()).json()).toEqual({
      canAdminister: true,
      available: false,
      repositories: [],
    })
    expect((await change({ enabled: true })).status).toBe(409)
    expect(publishing.change).not.toHaveBeenCalled()
  })
})
