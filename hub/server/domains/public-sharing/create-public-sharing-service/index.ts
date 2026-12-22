import { randomUUID } from "node:crypto"

import { Prisma, type PrismaClient } from "../../../generated/prisma/client.ts"
import { createShareLink } from "../../../repositories/public-sharing/create-share-link/index.ts"
import { countActiveShareLinks } from "../../../repositories/public-sharing/count-active-share-links/index.ts"
import { findShareLink } from "../../../repositories/public-sharing/find-share-link/index.ts"
import { findShareableBuild } from "../../../repositories/public-sharing/find-shareable-build/index.ts"
import { listShareableBuilds } from "../../../repositories/public-sharing/list-shareable-builds/index.ts"
import { getSharingSetting } from "../../../repositories/public-sharing/get-sharing-setting/index.ts"
import { initializeSharingSetting } from "../../../repositories/public-sharing/initialize-sharing-setting/index.ts"
import { listShareLinkExpirations } from "../../../repositories/public-sharing/list-share-link-expirations/index.ts"
import { listShareLinks } from "../../../repositories/public-sharing/list-share-links/index.ts"
import { revokeAllShareLinks } from "../../../repositories/public-sharing/revoke-all-share-links/index.ts"
import { revokeExportShareLinks } from "../../../repositories/public-sharing/revoke-export-share-links/index.ts"
import { revokeShareLink } from "../../../repositories/public-sharing/revoke-share-link/index.ts"
import { startRevokingShareLinks } from "../../../repositories/public-sharing/start-revoking-share-links/index.ts"
import { updateShareLinkPassword } from "../../../repositories/public-sharing/update-share-link-password/index.ts"
import { updateShareLinkExpirations } from "../../../repositories/public-sharing/update-share-link-expirations/index.ts"
import { updateSharingSetting } from "../../../repositories/public-sharing/update-sharing-setting/index.ts"
import { lockAdministratorHubSession } from "../../../repositories/hub-sessions/lock-administrator-hub-session/index.ts"
import { lockSharingSetting } from "../../../repositories/public-sharing/lock-sharing-setting/index.ts"
import { updateSharePasswordRequirement } from "../../../repositories/public-sharing/update-share-password-requirement/index.ts"
import { advancePasswordlessShareLinkPolicies } from "../../../repositories/public-sharing/advance-passwordless-share-link-policies/index.ts"
import { createSecurityAudit } from "../../../repositories/security-audits/create-security-audit/index.ts"
import { recordRepositoryAudit } from "../../../repositories/security-audits/record-repository-audit/index.ts"
import {
  hostedPublicSharingSettingKey,
  publicSharingSettingKey,
} from "../../../utils/public-sharing-setting-key/index.ts"
import { isHubGeneratedBranch } from "../../../utils/is-hub-generated-branch/index.ts"
import { hashPublicSharePassword } from "../../public-share-export/hash-public-share-password/index.ts"
import { isPublicSharePasswordLengthValid } from "../../public-share-export/is-public-share-password-length-valid/index.ts"
import {
  maximumPublicSharePasswordBytes,
  minimumPublicSharePasswordCharacters,
} from "../../public-share-export/types.ts"
import { authorizeHostedSharing } from "../authorize-hosted-sharing/index.ts"
import { configureHostedSharingPolicy } from "../configure-hosted-sharing-policy/index.ts"
import { PublicSharingConfigurationError, PublicSharingError } from "../errors.ts"
import { isPublicShareEligible } from "../is-public-share-eligible/index.ts"
import {
  canManageAllShareLinks,
  lockHostedSharingApproval,
} from "../lock-hosted-sharing-approval/index.ts"
import { parseShareLinkMaximumDays } from "../parse-share-link-maximum-days/index.ts"
import { readHostedPublicSharingEnabled } from "../read-hosted-public-sharing-enabled/index.ts"
import { publishPublicSharePolicy } from "../publish-public-share-policy/index.ts"
import type {
  PublicShareExports,
  PublicSharingService,
  ShareLinkExpiration,
  ShareLinkSummary,
} from "../types.ts"

const durationDays: Record<ShareLinkExpiration, 1 | 7 | 30> = {
  one_day: 1,
  seven_days: 7,
  thirty_days: 30,
}

const ineligibleBuildMessage = "This Build can't be shared publicly."
// Policies rewritten at once when the password requirement changes.
const policyWriteConcurrency = 8

function presentLink({
  build,
  backend,
  exportState,
  passwordHash,
  policyRevision,
  writtenPolicyRevision,
  ...link
}: Awaited<ReturnType<typeof listShareLinks>>[number]): ShareLinkSummary {
  return {
    ...link,
    buildNumber: build.number,
    backend,
    exportStatus:
      backend !== "export"
        ? null
        : exportState === "active"
          ? writtenPolicyRevision === policyRevision
            ? "ready"
            : "updating"
          : exportState === "revoked"
            ? null
            : exportState,
    hasPassword: passwordHash !== null,
  }
}

/**
 * Hashes an export link's password, which Hub never stores in plaintext. Without one, the link has
 * no password only while optional passwords are allowed.
 */
async function hashExportPassword(password: string | null | undefined, optional: boolean) {
  if (!password) {
    if (optional) return null
    throw new PublicSharingError(
      "password_required",
      `Public links need a password of at least ${minimumPublicSharePasswordCharacters} characters.`,
    )
  }
  if (!isPublicSharePasswordLengthValid(password)) {
    throw new PublicSharingError(
      "invalid_password",
      `Use a password with at least ${minimumPublicSharePasswordCharacters} characters and at most ${maximumPublicSharePasswordBytes} bytes.`,
    )
  }
  return hashPublicSharePassword(password)
}

function refusePassword(password: string | undefined) {
  if (password) {
    throw new PublicSharingError(
      "invalid_password",
      "This Hub cannot protect links with a password.",
    )
  }
}

function isAvailableLink(
  link: Awaited<ReturnType<typeof findShareLink>>,
  setting: Awaited<ReturnType<typeof getSharingSetting>>,
  now: Date,
  hosted: boolean,
) {
  const prototype = link?.build.prototype
  return Boolean(
    setting?.publicSharingEnabled &&
    link &&
    link.backend === "legacy" &&
    !link.revokedAt &&
    link.expiresAt > now &&
    link.build.state === "successful" &&
    link.build.artifacts.length > 0 &&
    prototype &&
    !prototype.replica &&
    !prototype.branchDeletedAt &&
    !prototype.repository.removedAt &&
    (hosted
      ? link.createdByExternalIdentityId &&
        prototype.repository.githubRepositoryId !== null &&
        prototype.repository.localPath === null &&
        link.build.artifacts.some(({ kind }) => kind === "dist")
      : !link.createdByExternalIdentityId && prototype.repository.localPath) &&
    prototype.branchName !== prototype.repository.defaultBranch &&
    !isHubGeneratedBranch(prototype.branchName),
  )
}

export async function createPublicSharingService(
  database: PrismaClient,
  environment: NodeJS.ProcessEnv,
  {
    mode = "local",
    exports: configuredExports,
  }: { mode?: "local" | "hosted"; exports?: PublicShareExports } = {},
): Promise<PublicSharingService> {
  const applicationOrigin = new URL(environment.HUB_APPLICATION_ORIGIN ?? "")
  const previewBaseOrigin = environment.HUB_PREVIEW_ORIGIN
    ? new URL(environment.HUB_PREVIEW_ORIGIN).origin
    : undefined
  const maximumDays = parseShareLinkMaximumDays(environment.HUB_SHARE_LINK_MAX_DAYS)
  const hosted = mode === "hosted"
  if (configuredExports && !hosted) {
    throw new PublicSharingConfigurationError(
      "Public share exports require GitHub sign-in and repository permissions.",
    )
  }
  const exports = hosted ? configuredExports : undefined
  // Export links share the hosted policy, so either setting keeps existing hosted links active.
  const allowedByDeployment =
    !hosted ||
    Boolean(exports) ||
    readHostedPublicSharingEnabled(environment.HUB_HOSTED_PUBLIC_SHARING_ENABLED)

  async function enqueueExports(shareLinkIds: string[]) {
    if (!exports) return
    try {
      await exports.enqueue(shareLinkIds)
    } catch (error) {
      // Recovery finds unfinished exports within a minute, so the request still succeeds.
      exports.logger.warn(
        { errorType: error instanceof Error ? error.name : "UnknownError" },
        "Public share export work was not enqueued; recovery will retry",
      )
    }
  }

  async function publishOrEnqueue(shareLinkId: string) {
    if (!exports) return "pending" as const
    try {
      if ((await publishPublicSharePolicy(database, exports.storage, shareLinkId)) === "written") {
        return "written" as const
      }
    } catch (error) {
      exports.logger.warn(
        { shareLinkId, errorType: error instanceof Error ? error.name : "UnknownError" },
        "Public share policy was not written; a worker will retry",
      )
    }
    await enqueueExports([shareLinkId])
    return "pending" as const
  }
  const key = hosted ? hostedPublicSharingSettingKey : publicSharingSettingKey
  const setting = await initializeSharingSetting(database, key)
  if (hosted) await configureHostedSharingPolicy(database, allowedByDeployment)
  // Turning exports off revokes their links even while legacy hosted sharing stays on. Workers
  // with drain settings then write the revoked policies.
  if (hosted && !exports) await revokeExportShareLinks(database, new Date())
  const isolationLevel = hosted
    ? Prisma.TransactionIsolationLevel.ReadCommitted
    : Prisma.TransactionIsolationLevel.Serializable

  const maximumMilliseconds = maximumDays * 24 * 60 * 60_000
  const links = await listShareLinkExpirations(database, hosted)
  const shortened = links
    .map((link) => ({
      id: link.id,
      expiresAt: new Date(link.createdAt.getTime() + maximumMilliseconds),
      currentExpiresAt: link.expiresAt,
      backend: link.backend,
    }))
    .filter(({ expiresAt, currentExpiresAt }) => expiresAt < currentExpiresAt)
  if (shortened.length > 0) {
    await updateShareLinkExpirations(database, shortened)
  }

  return {
    applicationOrigin: applicationOrigin.origin,
    previewBaseOrigin,
    ...(exports ? { publicShareOrigin: exports.origin } : {}),
    maximumDays,
    ...(hosted
      ? {
          hosted: {
            authorize: (input) => authorizeHostedSharing(database, allowedByDeployment, input),
          },
        }
      : {}),
    async getSettings() {
      const current = (await getSharingSetting(database, key)) ?? setting
      return {
        enabled: allowedByDeployment && current.publicSharingEnabled,
        revision: current.revision,
        activeLinkCount: await countActiveShareLinks(database, new Date(), hosted),
        passwordRequirement: exports
          ? current.optionalSharePasswords
            ? "optional"
            : "required"
          : null,
      }
    },
    async getPasswordRequirement() {
      if (!exports) return null
      const current = await getSharingSetting(database, key)
      return current?.optionalSharePasswords ? "optional" : "required"
    },
    async changePasswordRequirement({ requirement, sessionDigest }) {
      if (!exports) {
        throw new PublicSharingError(
          "invalid_password",
          "This Hub cannot protect links with a password.",
        )
      }
      const optional = requirement === "optional"
      const advanced = await database.$transaction(
        async (transaction) => {
          // Rechecked under lock, so a session or role revoked during the request can't apply it.
          const administrator = await lockAdministratorHubSession(transaction, sessionDigest)
          if (!administrator) {
            throw new PublicSharingError("forbidden", "Hub administrator access is required.")
          }
          // Serializes concurrent changes, so a repeated request reports that nothing changed.
          await lockSharingSetting(transaction, key)
          const current = await getSharingSetting(transaction, key)
          if (!current) throw new Error("Public sharing settings are missing.")
          if (current.optionalSharePasswords === optional) {
            throw new PublicSharingError(
              "state_changed",
              "Public link passwords already have that requirement.",
            )
          }
          await updateSharePasswordRequirement(transaction, { id: current.id, optional })
          const links = await advancePasswordlessShareLinkPolicies(transaction, new Date())
          await createSecurityAudit(transaction, {
            id: randomUUID(),
            type: "share_password_requirement_changed",
            actorMembershipId: administrator.membershipId,
            requirement,
          })
          return links.map(({ id }) => id)
        },
        { isolationLevel },
      )
      // Publish directly: a worker already running for a link may finish without seeing the change.
      for (let start = 0; start < advanced.length; start += policyWriteConcurrency) {
        await Promise.all(
          advanced.slice(start, start + policyWriteConcurrency).map(publishOrEnqueue),
        )
      }
    },
    async changeSettings(operation) {
      if (hosted) {
        throw new PublicSharingError("forbidden", "The deployment controls public sharing.")
      }
      return database.$transaction(
        async (transaction) => {
          const current = await getSharingSetting(transaction)
          if (!current) throw new Error("Public sharing settings are missing.")
          const enabled = operation === "enable"
          if (current.publicSharingEnabled === enabled) {
            throw new PublicSharingError("state_changed", "Public sharing already has that state.")
          }
          const changed = await updateSharingSetting(transaction, { id: current.id, enabled })
          if (!enabled) {
            await revokeAllShareLinks(transaction, new Date())
          }
          return { enabled: changed.publicSharingEnabled, revision: changed.revision }
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      )
    },
    async isEnabled() {
      if (!allowedByDeployment) return false
      return Boolean((await getSharingSetting(database, key))?.publicSharingEnabled)
    },
    async listLinks(prototypeId, approval, page) {
      const records = hosted
        ? await database.$transaction(async (transaction) => {
            if (!allowedByDeployment) {
              throw new PublicSharingError("disabled", "Public sharing is disabled.")
            }
            await lockHostedSharingApproval(transaction, approval, { prototypeId })
            return listShareLinks(transaction, prototypeId, true, page)
          })
        : await listShareLinks(database, prototypeId, false, page)
      return records.map(presentLink)
    },
    async createLink(input) {
      const label = input.label.trim()
      if (!label || Buffer.byteLength(label, "utf8") > 100) {
        throw new PublicSharingError(
          "invalid_label",
          "Enter a link label containing at most 100 bytes.",
        )
      }
      const selectedDays = durationDays[input.expiration]
      if (selectedDays > maximumDays) {
        throw new PublicSharingError(
          "invalid_expiration",
          "Choose an expiration allowed by this Hub.",
        )
      }
      const initialSetting = await getSharingSetting(database, key)
      if (!allowedByDeployment || !initialSetting?.publicSharingEnabled) {
        throw new PublicSharingError("disabled", "Public sharing is disabled.")
      }
      if (hosted && input.approval?.userId !== input.createdById) {
        throw new PublicSharingError("forbidden", "Current GitHub sharing permission is required.")
      }
      const initialBuild = await findShareableBuild(database, input, hosted)
      const buildError = exports
        ? ineligibleBuildMessage
        : hosted
          ? "Choose a successful Build with an available preview."
          : "Choose a successful local Build with an available preview."
      if (
        !initialBuild ||
        initialBuild.prototype.branchName === initialBuild.prototype.repository.defaultBranch ||
        (exports &&
          !(await isPublicShareEligible(database, {
            id: initialBuild.id,
            githubWorkflowRunId: initialBuild.githubWorkflowRunId,
            githubRepositoryId: initialBuild.prototype.repository.githubRepositoryId,
          })))
      ) {
        throw new PublicSharingError("unavailable_build", buildError)
      }
      if (!exports) refusePassword(input.password)
      const passwordHash = exports
        ? await hashExportPassword(input.password, initialSetting.optionalSharePasswords)
        : null
      const created = await database.$transaction(
        async (transaction) => {
          const approval = hosted
            ? await lockHostedSharingApproval(transaction, input.approval, input)
            : undefined
          const currentSetting = await getSharingSetting(transaction, key)
          if (!currentSetting?.publicSharingEnabled) {
            throw new PublicSharingError("disabled", "Public sharing is disabled.")
          }
          if (currentSetting.revision !== initialSetting.revision) {
            throw new PublicSharingError(
              "policy_changed",
              "Public sharing changed while this link was being created.",
            )
          }
          const build = await findShareableBuild(transaction, input, hosted)
          if (
            !build ||
            build.id !== initialBuild.id ||
            build.prototype.branchName === build.prototype.repository.defaultBranch
          ) {
            throw new PublicSharingError("unavailable_build", buildError)
          }
          const createdAt = new Date()
          const link = await createShareLink(transaction, {
            buildId: build.id,
            createdAt,
            ...(approval ? { createdByExternalIdentityId: approval.identity.id } : {}),
            createdById: input.createdById,
            createdByLogin: input.createdByLogin,
            expiresAt: new Date(createdAt.getTime() + selectedDays * 24 * 60 * 60_000),
            label,
            prototypeId: input.prototypeId,
            publicId: randomUUID(),
            ...(exports ? { exportLink: { passwordHash } } : {}),
          })
          if (input.actorMembershipId) {
            await recordRepositoryAudit(transaction, {
              action: "share_link.created",
              repositoryId: input.repositoryId,
              targetId: link.id,
              actorMembershipId: input.actorMembershipId,
            })
          }
          return presentLink({ ...link, build: { number: input.buildNumber } })
        },
        { isolationLevel },
      )
      if (created.backend === "export") await enqueueExports([created.id])
      return created
    },
    listShareableBuilds(input) {
      return listShareableBuilds(database, input, hosted, Boolean(exports))
    },
    async isShareableBuild(input) {
      const build = await findShareableBuild(database, input, hosted)
      if (!build || build.prototype.branchName === build.prototype.repository.defaultBranch) {
        return false
      }
      return (
        !exports ||
        Boolean(
          await isPublicShareEligible(database, {
            id: build.id,
            githubWorkflowRunId: build.githubWorkflowRunId,
            githubRepositoryId: build.prototype.repository.githubRepositoryId,
          }),
        )
      )
    },
    async publishRevocations(shareLinkIds) {
      let pending = false
      for (const shareLinkId of shareLinkIds) {
        if ((await publishOrEnqueue(shareLinkId)) !== "written") pending = true
      }
      return pending ? "revoking" : "revoked"
    },
    async revokeLink(input) {
      const initialSetting = await getSharingSetting(database, key)
      if (!allowedByDeployment || !initialSetting?.publicSharingEnabled) {
        throw new PublicSharingError("disabled", "Public sharing is disabled.")
      }
      const revoked = await database.$transaction(
        async (transaction) => {
          const approval = hosted
            ? await lockHostedSharingApproval(transaction, input.approval, input, {
                creatorOnly: true,
              })
            : undefined
          const currentSetting = await getSharingSetting(transaction, key)
          if (!currentSetting?.publicSharingEnabled) {
            throw new PublicSharingError("disabled", "Public sharing is disabled.")
          }
          if (currentSetting.revision !== initialSetting.revision) {
            throw new PublicSharingError(
              "policy_changed",
              "Public sharing changed while this link was being revoked.",
            )
          }
          // Without write access, a user can revoke only the links they created.
          const createdByExternalIdentityId =
            approval && !canManageAllShareLinks(approval) ? approval.identity.id : undefined
          const existing = await transaction.shareLink.findUnique({
            where: { publicId: input.publicId },
            select: { id: true, backend: true },
          })
          const revoked = await revokeShareLink(
            transaction,
            { ...input, revokedAt: new Date(), createdByExternalIdentityId },
            hosted,
          )
          if (!revoked || !existing) return null
          if (existing.backend === "export") {
            await startRevokingShareLinks(transaction, { id: existing.id })
          }
          if (input.actorMembershipId) {
            await recordRepositoryAudit(transaction, {
              action: "share_link.revoked",
              repositoryId: input.repositoryId,
              targetId: existing.id,
              actorMembershipId: input.actorMembershipId,
            })
          }
          return existing
        },
        { isolationLevel },
      )
      if (!revoked) return false
      if (revoked.backend !== "export") return "revoked"
      return (await publishOrEnqueue(revoked.id)) === "written" ? "revoked" : "revoking"
    },
    async changePassword(input) {
      if (!hosted || !exports) {
        throw new PublicSharingError(
          "invalid_password",
          "This Hub cannot protect links with a password.",
        )
      }
      const initialSetting = await getSharingSetting(database, key)
      if (!initialSetting?.publicSharingEnabled) {
        throw new PublicSharingError("disabled", "Public sharing is disabled.")
      }
      // Null removes a password; an empty replacement is a mistake, not a removal.
      if (input.password === "") {
        throw new PublicSharingError(
          "invalid_password",
          `Use a password with at least ${minimumPublicSharePasswordCharacters} characters and at most ${maximumPublicSharePasswordBytes} bytes.`,
        )
      }
      const passwordHash = await hashExportPassword(
        input.password,
        initialSetting.optionalSharePasswords,
      )
      const changed = await database.$transaction(
        async (transaction) => {
          await lockHostedSharingApproval(transaction, input.approval, input)
          const currentSetting = await getSharingSetting(transaction, key)
          if (currentSetting?.revision !== initialSetting.revision) {
            throw new PublicSharingError(
              "policy_changed",
              "Public sharing changed while this password was being changed.",
            )
          }
          const [link] = await updateShareLinkPassword(transaction, {
            prototypeId: input.prototypeId,
            publicId: input.publicId,
            now: new Date(),
            passwordHash,
          })
          if (!link) {
            throw new PublicSharingError("not_found", "Active share link not found.")
          }
          if (input.actorMembershipId) {
            await recordRepositoryAudit(transaction, {
              action: "share_link.password_changed",
              repositoryId: input.repositoryId,
              targetId: link.id,
              actorMembershipId: input.actorMembershipId,
            })
          }
          return link
        },
        { isolationLevel },
      )
      // A pending export writes its first policy after its files, from the saved password.
      if (changed.exportState !== "active") {
        await enqueueExports([changed.id])
        return "pending"
      }
      return publishOrEnqueue(changed.id)
    },
    async readPublicLink(publicId) {
      if (!allowedByDeployment) return null
      const [current, link] = await Promise.all([
        getSharingSetting(database, key),
        findShareLink(database, { publicId }),
      ])
      if (
        !link ||
        link.backend !== "legacy" ||
        !previewBaseOrigin ||
        hosted !== (link.createdByExternalIdentityId !== null)
      ) {
        return null
      }
      const now = new Date()
      const available = isAvailableLink(link, current, now, hosted)
      if (hosted && !available) return null
      if (!current?.publicSharingEnabled) return { state: "disabled" }
      if (link.revokedAt) return { state: "revoked" }
      if (link.expiresAt <= now) return { state: "expired" }
      if (!available) return { state: "unavailable" }
      return {
        state: "active",
        id: link.id,
        buildId: link.buildId,
        buildNumber: link.build.number,
        expiresAt: link.expiresAt,
        label: link.label,
        prototypeName:
          link.build.prototype.name ??
          (hosted ? "Shared prototype" : link.build.prototype.branchName),
        startPage: link.build.prototype.startPage ?? "/",
      }
    },
    async readAvailableLink(shareLinkId, buildId) {
      if (!allowedByDeployment || !previewBaseOrigin) return null
      const [current, link] = await Promise.all([
        getSharingSetting(database, key),
        findShareLink(database, { id: shareLinkId }),
      ])
      return link?.buildId === buildId && isAvailableLink(link, current, new Date(), hosted)
        ? {
            expiresAt: link.expiresAt,
            startPage: link.build.prototype.startPage ?? "/",
            ...(hosted ? { hosted: true } : {}),
          }
        : null
    },
  }
}
