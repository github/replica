import { createHash } from "node:crypto"
import { localBuildExecutionTimeoutMs, localBuildStaleAfterMs } from "../constants.ts"

import { discoverLocalRepositories } from "../../../integrations/git/discover-local-repositories/index.ts"
import { readLocalBuildPackage } from "../../../integrations/local-replica-build/read-local-build-package/index.ts"
import { runLocalReplicaBuild } from "../../../integrations/local-replica-build/run-local-replica-build/index.ts"
import type { LocalReplicaBuildRunner } from "../../../integrations/local-replica-build/run-local-replica-build/types.ts"
import { completeLocalBuildFailure } from "../../../repositories/local-builds/complete-local-build-failure/index.ts"
import { completeLocalBuildSuccess } from "../../../repositories/local-builds/complete-local-build-success/index.ts"
import { findLocalDeveloper } from "../../../repositories/local-builds/find-local-developer/index.ts"
import { markLocalBuildRunning } from "../../../repositories/local-builds/mark-local-build-running/index.ts"
import { prepareLocalBuild } from "../prepare-local-build/index.ts"
import { recordSuccessfulBuildAnalytics } from "../../analytics/record-event/index.ts"
import { LocalBuildPreconditionError } from "../errors.ts"
import type { LocalBuildSynchronizationSummary, SynchronizeLocalBuildsInput } from "./types.ts"

function artifactKey(buildId: string, leaseId: string, artifactPath: string) {
  const pathDigest = createHash("sha256").update(artifactPath).digest("hex").slice(0, 32)
  return `build${buildId.replaceAll("-", "")}${leaseId.replaceAll("-", "")}${pathDigest}`
}

export async function synchronizeLocalBuilds({
  database,
  storage,
  prototypeRoot,
  actionRoot,
  temporaryRoot,
  logger,
  discover = discoverLocalRepositories,
  runBuild = runLocalReplicaBuild,
}: SynchronizeLocalBuildsInput): Promise<LocalBuildSynchronizationSummary> {
  const localDeveloper = await findLocalDeveloper(database)
  if (!localDeveloper) {
    throw new LocalBuildPreconditionError(
      "Sign in as the local developer before running local Builds.",
    )
  }
  const observedAt = new Date()
  const discovery = await discover(prototypeRoot)
  const summary: LocalBuildSynchronizationSummary = {
    repositories: discovery.repositories.length,
    branches: 0,
    queued: 0,
    unchanged: 0,
    successful: 0,
    failed: 0,
    discoveryFailures: discovery.failures.length,
  }
  for (const failure of discovery.failures) {
    logger.warn(
      { repositoryPath: failure.path, errorType: failure.errorType },
      "Local repository discovery failed",
    )
  }

  for (const repository of discovery.repositories) {
    for (const branch of repository.branches) {
      summary.branches += 1
      let prepared
      try {
        prepared = await prepareLocalBuild(database, {
          repositoryPath: repository.path,
          repositoryName: repository.name,
          defaultBranch: repository.defaultBranch,
          branchName: branch.name,
          commitSha: branch.commitSha,
          authorName: branch.authorName,
          authorEmail: branch.authorEmail,
          authoredAt: branch.authoredAt,
          observedAt,
          localUserId: localDeveloper.userId,
        })
      } catch (error) {
        summary.failed += 1
        logger.error(
          {
            repositoryPath: repository.path,
            branchName: branch.name,
            errorType: error instanceof Error ? error.name : "UnknownError",
          },
          "Local Build preparation failed",
        )
        continue
      }
      if (prepared.status === "unchanged" || prepared.status === "stale") {
        summary.unchanged += 1
        continue
      }
      summary.queued += 1
      let result: Awaited<ReturnType<LocalReplicaBuildRunner>> | undefined
      let leaseId: string | null = null
      const newlyWrittenKeys: string[] = []
      const buildId = prepared.buildId
      function logCleanupFailure(error: unknown) {
        logger.warn(
          {
            buildId,
            errorType: error instanceof Error ? error.name : "UnknownError",
          },
          "Local Build cleanup failed",
        )
      }
      try {
        leaseId = await markLocalBuildRunning(
          database,
          prepared.buildId,
          new Date(Date.now() + localBuildStaleAfterMs),
        )
        if (!leaseId) {
          summary.queued -= 1
          summary.unchanged += 1
          continue
        }
        result = await runBuild({
          repositoryPath: repository.path,
          commitSha: branch.commitSha,
          actionRoot,
          temporaryRoot,
          executionTimeoutMs: localBuildExecutionTimeoutMs,
          onCleanupError: logCleanupFailure,
        })
        const files = await readLocalBuildPackage(result.packageDirectory)
        const artifacts = []
        for (const file of files) {
          const storageKey = artifactKey(prepared.buildId, leaseId, file.path)
          const write = await storage.write(storageKey, file.bytes)
          if (write.status === "ok") newlyWrittenKeys.push(storageKey)
          else if (write.status === "already-exists") {
            const existing = await storage.read(storageKey)
            if (
              existing.status !== "ok" ||
              !Buffer.from(existing.bytes).equals(Buffer.from(file.bytes))
            ) {
              throw new Error(`Artifact storage contains different bytes for ${file.path}.`)
            }
          } else {
            throw new Error(`Artifact storage rejected ${file.path} with ${write.status}.`)
          }
          artifacts.push({
            path: file.path,
            kind: file.kind,
            storageKey,
            byteLength: file.bytes.byteLength,
          })
        }
        const { repositoryId, prototypeId } = prepared
        if (
          !(await completeLocalBuildSuccess(database, buildId, leaseId, artifacts, (tx) =>
            recordSuccessfulBuildAnalytics(tx, { repositoryId, prototypeId, buildId }),
          ))
        ) {
          throw new Error("The local Build lease expired before completion.")
        }
        summary.successful += 1
      } catch (error) {
        for (const key of newlyWrittenKeys) {
          try {
            const deletion = await storage.delete(key)
            if (deletion.status !== "ok" && deletion.status !== "not-found") {
              logger.warn(
                { buildId: prepared.buildId, status: deletion.status },
                "Local Build artifact cleanup failed",
              )
            }
          } catch (cleanupError) {
            logger.warn(
              {
                buildId: prepared.buildId,
                errorType: cleanupError instanceof Error ? cleanupError.name : "UnknownError",
              },
              "Local Build artifact cleanup failed",
            )
          }
        }
        const message = error instanceof Error ? error.message : "The local Build failed."
        if (leaseId) {
          await completeLocalBuildFailure(
            database,
            prepared.buildId,
            leaseId,
            message || "The local Build failed.",
          ).catch((persistenceError: unknown) => {
            logger.error(
              {
                buildId: prepared.buildId,
                errorType:
                  persistenceError instanceof Error ? persistenceError.name : "UnknownError",
              },
              "Local Build failure persistence failed",
            )
          })
        }
        summary.failed += 1
        logger.error(
          {
            repositoryPath: repository.path,
            branchName: branch.name,
            buildId: prepared.buildId,
            errorType: error instanceof Error ? error.name : "UnknownError",
          },
          "Local Build failed",
        )
      } finally {
        await result?.cleanup().catch(logCleanupFailure)
      }
    }
  }

  return summary
}
