import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { describe, expect, it, vi } from "vitest"

import { createApp } from "../../../create-app"
import { prisma } from "../../../integrations/prisma"
import type { AuthenticationRouteDependencies } from "../auth/types"
import { createProductRouteDependencies } from "../product/create-product-route-dependencies"
import { createEnsembleRouteDependencies } from "./create-ensemble-route-dependencies"

type Session = NonNullable<
  Awaited<ReturnType<AuthenticationRouteDependencies["currentSession"]["restore"]>>
>

interface PresentedArtifact {
  id: string
  parentIds: string[]
  kind: string
  seat: string | null
  origin: string
  status: string
  attempt: number
  html: string
  contentHash: string
  changeKinds: string[]
  violations: { code: string; changeKind?: string }[]
}

interface PresentedSession {
  id: string
  state: string
  acceptanceCriteria: string[]
  artifacts: PresentedArtifact[]
  events: { sequence: number; type: string; seat: string | null; artifactId: string | null }[]
}

const applicationOrigin = "http://127.0.0.1:5173"
const headers = {
  cookie: "hub_session=member-session",
  "content-type": "application/json",
  origin: applicationOrigin,
}
const brief = {
  title: "First repository onboarding",
  brief: "Help a developer connect their first GitHub repository.",
}

async function withServer(
  restore: AuthenticationRouteDependencies["currentSession"]["restore"],
  operation: (baseUrl: string) => Promise<void>,
  { ensemble = true } = {},
) {
  const authentication: AuthenticationRouteDependencies = {
    currentSession: { restore },
    signOut: { applicationOrigin, secureCookie: false, end: vi.fn() },
  }
  const server = createServer(
    createApp({
      authentication,
      product: createProductRouteDependencies({
        authorizeReviewMutation: () => Promise.resolve(true),
      }),
      ...(ensemble ? { ensemble: createEnsembleRouteDependencies({ database: prisma }) } : {}),
    }),
  )
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  try {
    const { port } = server.address() as AddressInfo
    await operation(`http://127.0.0.1:${port}`)
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()))
    })
  }
}

async function createMember(login: string, provider = "local"): Promise<Session> {
  const user = await prisma.user.create({
    data: { profile: { create: { provider, login, name: login } } },
  })
  return {
    membershipId: randomUUID(),
    userId: user.id,
    provider,
    sessionProvider: provider,
    login,
    name: login,
    role: "MEMBER",
  }
}

async function createRepository() {
  const repository = await prisma.repository.create({
    data: {
      nameWithOwner: `team/ensemble-${randomUUID()}`,
      defaultBranch: "main",
      localPath: `/workspace/ensemble-${randomUUID()}`,
    },
  })
  return { repository, path: `/api/repositories/${repository.id}/ensemble/sessions` }
}

function post(url: string, body: unknown, requestHeaders: Record<string, string> = headers) {
  return fetch(url, { method: "POST", headers: requestHeaders, body: JSON.stringify(body) })
}

async function startSession(baseUrl: string, path: string) {
  const created = await post(`${baseUrl}${path}`, brief)
  expect(created.status).toBe(201)
  const { id } = (await created.json()) as { id: string }
  return readSession(baseUrl, path, id)
}

async function readSession(baseUrl: string, path: string, id: string) {
  const response = await fetch(`${baseUrl}${path}/${id}`, { headers })
  expect(response.status).toBe(200)
  const session = (await response.json()) as PresentedSession
  function find(predicate: (artifact: PresentedArtifact) => boolean) {
    const artifact = session.artifacts.find(predicate)
    if (!artifact) throw new Error("Expected artifact")
    return artifact
  }
  return {
    session,
    baseline: find((artifact) => artifact.kind === "baseline"),
    loomRejected: find((artifact) => artifact.seat === "loom" && artifact.attempt === 1),
    loom: find((artifact) => artifact.seat === "loom" && artifact.attempt === 2),
    echo: find((artifact) => artifact.seat === "echo"),
  }
}

function decide(
  baseUrl: string,
  path: string,
  sessionId: string,
  artifact: { id: string; contentHash: string },
  decision: "accept" | "reject",
  contentHash = artifact.contentHash,
) {
  return post(`${baseUrl}${path}/${sessionId}/proposals/${artifact.id}/decision`, {
    decision,
    contentHash,
  })
}

describe("Ensemble API", () => {
  it("mounts no Ensemble route when its dependencies are absent", async () => {
    const { repository, path } = await createRepository()
    const member = await createMember("mona")

    await withServer(
      vi.fn().mockResolvedValue(member),
      async (baseUrl) => {
        const unknownPath = `/api/repositories/${repository.id}/not-a-feature/sessions`
        for (const [method, body] of [
          ["GET", undefined],
          ["POST", JSON.stringify(brief)],
          ["POST", "{"],
        ] as const) {
          const [ensemble, unknown] = await Promise.all(
            [path, unknownPath].map((target) =>
              fetch(`${baseUrl}${target}`, { method, headers, body }),
            ),
          )
          expect({ status: ensemble!.status, body: await ensemble!.text() }).toEqual({
            status: unknown!.status,
            body: await unknown!.text(),
          })
        }
      },
      { ensemble: false },
    )
    expect(await prisma.ensembleSession.count()).toBe(0)
  })

  it("advertises Ensemble in the workspace only when its routes are mounted", async () => {
    const member = await createMember("mona")
    for (const ensemble of [true, false]) {
      await withServer(
        vi.fn().mockResolvedValue(member),
        async (baseUrl) => {
          const response = await fetch(`${baseUrl}/api/workspace`, { headers })
          expect(response.status).toBe(200)
          const workspace = (await response.json()) as Record<string, unknown>
          if (ensemble) expect(workspace.ensembleAvailable).toBe(true)
          else expect(workspace).not.toHaveProperty("ensembleAvailable")
        },
        { ensemble },
      )
    }
  })

  it("admits only people signed in to Hub with access to a visible repository", async () => {
    const { repository, path } = await createRepository()
    const member = await createMember("mona")
    const githubMember = await createMember("octocat", "github")
    const restore = vi.fn().mockResolvedValue(member)

    await withServer(restore, async (baseUrl) => {
      const { session } = await startSession(baseUrl, path)

      const withoutCookie = { "content-type": headers["content-type"], origin: headers.origin }
      for (const credentials of [
        withoutCookie,
        { ...withoutCookie, authorization: "Bearer agent-token" },
      ]) {
        expect((await fetch(`${baseUrl}${path}`, { headers: credentials })).status).toBe(401)
        expect((await post(`${baseUrl}${path}`, brief, credentials)).status).toBe(401)
      }

      restore.mockResolvedValue(githubMember)
      expect((await fetch(`${baseUrl}${path}/${session.id}`, { headers })).status).toBe(404)
      expect((await post(`${baseUrl}${path}`, brief)).status).toBe(404)

      restore.mockResolvedValue(member)
      await prisma.repository.update({
        where: { id: repository.id },
        data: { removedAt: new Date("2026-12-01T00:00:00Z") },
      })
      expect((await fetch(`${baseUrl}${path}`, { headers })).status).toBe(404)
      expect((await fetch(`${baseUrl}${path}/${session.id}`, { headers })).status).toBe(404)
    })
    expect(await prisma.ensembleSession.count()).toBe(1)
  })

  it("rejects every mutation without the Hub origin", async () => {
    const { path } = await createRepository()
    const member = await createMember("mona")

    await withServer(vi.fn().mockResolvedValue(member), async (baseUrl) => {
      const { session, loom } = await startSession(baseUrl, path)
      await decide(baseUrl, path, session.id, loom, "accept")
      await post(`${baseUrl}${path}/${session.id}/versions`, {})
      const merged = await readSession(baseUrl, path, session.id)
      const version = merged.session.artifacts.find((artifact) => artifact.kind === "version")!

      const withoutOrigin = { cookie: headers.cookie, "content-type": headers["content-type"] }
      for (const requestHeaders of [withoutOrigin, { ...headers, origin: "https://evil.test" }]) {
        for (const [target, body] of [
          [path, brief],
          [
            `${path}/${session.id}/proposals/${loom.id}/decision`,
            { decision: "reject", contentHash: loom.contentHash },
          ],
          [`${path}/${session.id}/versions`, {}],
          [
            `${path}/${session.id}/versions/${version.id}/approval`,
            { contentHash: version.contentHash },
          ],
        ] as const) {
          expect((await post(`${baseUrl}${target}`, body, requestHeaders)).status).toBe(403)
        }
      }

      const after = await readSession(baseUrl, path, session.id)
      expect(after.session).toEqual(merged.session)
      expect(await prisma.ensembleSession.count()).toBe(1)
    })
  })

  it("runs the scripted first round with one policy rejection and one correction", async () => {
    const { path } = await createRepository()
    const member = await createMember("mona")

    await withServer(vi.fn().mockResolvedValue(member), async (baseUrl) => {
      const { session, baseline, loomRejected, loom, echo } = await startSession(baseUrl, path)

      expect(session.state).toBe("reviewing")
      expect(session.acceptanceCriteria.length).toBeGreaterThan(0)
      expect(session.artifacts).toHaveLength(4)
      expect(session.artifacts.every((artifact) => artifact.origin === "scripted")).toBe(true)
      expect(baseline).toMatchObject({ seat: "forge", status: "admitted", parentIds: [] })
      expect(loomRejected.status).toBe("rejected")
      expect(loomRejected.violations).toContainEqual(
        expect.objectContaining({ code: "change_outside_scope", changeKind: "content" }),
      )
      expect(loom).toMatchObject({ status: "admitted", changeKinds: ["presentation"] })
      expect(echo).toMatchObject({ status: "admitted", changeKinds: ["content"] })
      for (const proposal of [loomRejected, loom, echo]) {
        expect(proposal.parentIds).toEqual([baseline.id])
      }

      const events = session.events
      expect(events.map((event) => event.sequence)).toEqual(events.map((_, index) => index + 1))
      expect(events[0]?.type).toBe("session.created")
      expect(events.at(-1)?.type).toBe("round.completed")
      expect(events).toContainEqual(
        expect.objectContaining({ type: "brief.framed", seat: "product" }),
      )
      expect(events).toHaveLength(session.artifacts.length + 3)
      for (const artifact of session.artifacts) {
        expect(events.filter((event) => event.artifactId === artifact.id)).toEqual([
          expect.objectContaining({
            type: artifact.status === "rejected" ? "policy.rejected" : "artifact.admitted",
            seat: artifact.seat,
          }),
        ])
      }

      const list = await fetch(`${baseUrl}${path}`, { headers })
      expect(list.status).toBe(200)
      expect(await list.json()).toMatchObject({
        seatOrigin: "scripted",
        sessions: [{ id: session.id, state: "reviewing" }],
      })
    })
  })

  it("binds decisions to reviewed content and lets a person change their mind", async () => {
    const { path } = await createRepository()
    const member = await createMember("mona")

    await withServer(vi.fn().mockResolvedValue(member), async (baseUrl) => {
      const { session, loomRejected, echo } = await startSession(baseUrl, path)

      const stale = await decide(
        baseUrl,
        path,
        session.id,
        echo,
        "accept",
        loomRejected.contentHash,
      )
      expect(stale.status).toBe(409)
      expect(await stale.json()).toMatchObject({ code: "stale_content" })

      const refused = await decide(baseUrl, path, session.id, loomRejected, "accept")
      expect(refused.status).toBe(422)
      expect(await refused.json()).toMatchObject({ code: "invalid_decision" })

      for (const [decision, status] of [
        ["accept", "accepted"],
        ["reject", "declined"],
        ["accept", "accepted"],
      ] as const) {
        const response = await decide(baseUrl, path, session.id, echo, decision)
        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({ status })
      }

      const after = await readSession(baseUrl, path, session.id)
      expect(after.echo.status).toBe("accepted")
      expect(after.loomRejected.status).toBe("rejected")
      expect(await prisma.ensembleDecision.count()).toBe(3)
    })
  })

  it("merges accepted proposals and approves only a version built from current decisions", async () => {
    const { path } = await createRepository()
    const member = await createMember("mona")

    await withServer(vi.fn().mockResolvedValue(member), async (baseUrl) => {
      const { session, baseline, loom, echo } = await startSession(baseUrl, path)
      const versions = `${baseUrl}${path}/${session.id}/versions`

      const empty = await post(versions, {})
      expect(empty.status).toBe(409)
      expect(await empty.json()).toMatchObject({ code: "nothing_accepted" })

      await decide(baseUrl, path, session.id, loom, "accept")
      await decide(baseUrl, path, session.id, echo, "accept")
      const mergedResponse = await post(versions, {})
      expect(mergedResponse.status).toBe(201)
      const merged = (await mergedResponse.json()) as { artifactId: string; contentHash: string }
      const { session: afterMerge } = await readSession(baseUrl, path, session.id)
      const version = afterMerge.artifacts.find((artifact) => artifact.id === merged.artifactId)!
      expect(version).toMatchObject({ kind: "version", contentHash: merged.contentHash })
      expect([...version.parentIds].sort()).toEqual([baseline.id, loom.id, echo.id].sort())
      expect([...version.changeKinds].sort()).toEqual(["content", "presentation"])
      expect(version.html).not.toBe(loom.html)
      expect(version.html).not.toBe(echo.html)

      function approve(artifact: { artifactId: string; contentHash: string }, hash?: string) {
        return post(`${versions}/${artifact.artifactId}/approval`, {
          contentHash: hash ?? artifact.contentHash,
        })
      }

      const staleContent = await approve(merged, baseline.contentHash)
      expect(staleContent.status).toBe(409)
      expect(await staleContent.json()).toMatchObject({ code: "stale_content" })

      await decide(baseUrl, path, session.id, echo, "reject")
      const staleBasis = await approve(merged)
      expect(staleBasis.status).toBe(409)
      expect(await staleBasis.json()).toMatchObject({ code: "stale_basis" })

      const remergedResponse = await post(versions, {})
      expect(remergedResponse.status).toBe(201)
      const remerged = (await remergedResponse.json()) as {
        artifactId: string
        contentHash: string
      }
      expect((await approve(remerged)).status).toBe(200)

      const { session: approved } = await readSession(baseUrl, path, session.id)
      expect(approved.state).toBe("approved")
      const approvedVersion = approved.artifacts.find(
        (artifact) => artifact.id === remerged.artifactId,
      )!
      expect(approvedVersion.status).toBe("approved")
      expect([...approvedVersion.parentIds].sort()).toEqual([baseline.id, loom.id].sort())

      for (const response of [
        await decide(baseUrl, path, session.id, echo, "accept"),
        await post(versions, {}),
        await approve(remerged),
      ]) {
        expect(response.status).toBe(409)
        expect(await response.json()).toMatchObject({ code: "session_closed" })
      }
    })
  })
})
