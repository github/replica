import pino from "pino"
import { describe, expect, it, vi } from "vitest"

import { prisma } from "../../../integrations/prisma"
import { registerLocalRepositories } from "."

const logger = pino({ level: "silent" })

describe("registerLocalRepositories()", () => {
  it("lists each local checkout for the local developer to administer without running Builds", async () => {
    const developer = await prisma.user.create({
      data: {
        externalIdentities: {
          create: { provider: "local", issuer: "local", subject: "local-developer" },
        },
      },
    })
    const membership = await prisma.membership.create({ data: { userId: developer.id } })
    const discover = vi.fn().mockResolvedValue({
      failures: [],
      repositories: [
        {
          path: "/prototypes/learning-demo",
          name: "learning-demo",
          defaultBranch: "main",
          branches: [],
        },
      ],
    })

    await registerLocalRepositories({
      database: prisma,
      prototypeRoot: "/prototypes",
      logger,
      discover,
    })

    const repository = await prisma.repository.findUniqueOrThrow({
      where: { localPath: "/prototypes/learning-demo" },
      select: {
        nameWithOwner: true,
        accessGrants: { select: { membershipId: true, accessLevel: true } },
        prototypes: { select: { id: true } },
      },
    })
    expect(repository).toEqual({
      nameWithOwner: "local/learning-demo",
      accessGrants: [{ membershipId: membership.id, accessLevel: "ADMIN" }],
      prototypes: [],
    })
  })
})
