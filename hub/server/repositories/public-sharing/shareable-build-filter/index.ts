import type { Prisma } from "../../../generated/prisma/client.ts"

export function shareableBuildFilter(
  input: { repositoryId: string; prototypeId: string },
  hosted: boolean,
) {
  return {
    prototypeId: input.prototypeId,
    state: "successful",
    artifacts: { some: { path: "dist/index.html", ...(hosted ? { kind: "dist" } : {}) } },
    prototype: {
      repositoryId: input.repositoryId,
      replica: false,
      branchDeletedAt: null,
      branchName: { not: "replica/install-workflow" },
      repository: {
        ...(hosted
          ? { githubRepositoryId: { not: null }, localPath: null }
          : { localPath: { not: null } }),
        removedAt: null,
      },
    },
  } satisfies Prisma.BuildWhereInput
}
