import { setTimeout as delay } from "node:timers/promises"

import type { RequestHandler } from "express"
import { z } from "zod"

import { hashAuthenticationValue } from "../../../../domains/authentication/hash-authentication-value/index.ts"
import { authorizeRepositoryReview } from "../../../../domains/review-comments/authorize-repository-review/index.ts"
import { readHubSessionCookie } from "../../../../integrations/express/read-hub-session-cookie/index.ts"
import { GitHubProviderRequestError } from "../../../../integrations/github/errors.ts"
import { canWriteRepository } from "../../../../utils/can-write-repository/index.ts"
import type { CurrentSessionDependencies } from "../../auth/types.ts"
import { readProductSession } from "../../product/read-product-session/index.ts"
import { readProductWithCurrentAuthority } from "../../product/read-product-with-current-authority/index.ts"
import { canBrowseTemplates } from "../../product/template-repository-access/index.ts"
import type { WorkspaceProductRouteDependencies } from "../../product/types.ts"

const inboxUnreadBudgetMs = 250
// Leave space for required reads in the shared PostgreSQL pool, even after a lookup times out.
const maxPendingInboxUnreadLookups = 2

export function get(
  session: CurrentSessionDependencies,
  product: WorkspaceProductRouteDependencies,
  manageSharing = false,
  /** Local sharing and hosted public share exports have a settings page for administrators. */
  sharingSettingsAvailable = manageSharing,
  /** The optional Ensemble mode is mounted. Omitted from the response otherwise. */
  ensembleAvailable = false,
): RequestHandler {
  let pendingInboxUnreadLookups = 0

  return async (request, response, next) => {
    try {
      const cookie = readHubSessionCookie(request)
      const initial = await readProductSession(cookie, session)
      if (!initial || !cookie) {
        response.status(401).json({ error: "Sign in to continue." })
        return
      }
      const selectedRepository = z.uuid().safeParse(request.query.repositoryId)
      const navigationOnly = request.query.view === "navigation"
      const read = await readProductWithCurrentAuthority(
        initial,
        cookie,
        session,
        async (viewer) => {
          const [repositories, welcomeHidden] = await Promise.all([
            product.listRepositories(viewer),
            product.welcome?.isHidden(viewer.userId),
          ])
          let inboxHasUnread: boolean | undefined
          const inbox = navigationOnly ? product.reviewInbox : undefined
          if (inbox && pendingInboxUnreadLookups < maxPendingInboxUnreadLookups) {
            const sessionDigest = hashAuthenticationValue(cookie)
            const deadline = new AbortController()
            pendingInboxUnreadLookups += 1
            const lookup = Promise.resolve()
              .then(() => inbox.hasUnread({ viewer, sessionDigest }, repositories))
              .finally(() => {
                pendingInboxUnreadLookups -= 1
              })
            try {
              inboxHasUnread = await Promise.race([
                lookup,
                delay(inboxUnreadBudgetMs, undefined, { signal: deadline.signal, ref: false }),
              ])
              if (inboxHasUnread === undefined) {
                request.log.warn("Inbox unread lookup exceeded its deadline")
              }
            } catch {
              request.log.warn("Inbox unread status unavailable")
            } finally {
              deadline.abort()
            }
          } else if (inbox) {
            request.log.debug("Inbox unread lookup skipped while busy")
          }
          const requested = selectedRepository.success
            ? selectedRepository.data.toLowerCase()
            : null
          const selected = navigationOnly
            ? undefined
            : (repositories.find(({ id }) => id === requested) ?? repositories[0])
          let permission = "none"
          let permissionUnavailable = false
          if (selected) {
            try {
              permission = (await product.getRepositoryPermission?.(viewer, selected.id)) ?? "none"
            } catch (error) {
              if (!(error instanceof GitHubProviderRequestError)) throw error
              // Permission uncertainty must not hide an otherwise readable gallery.
              permissionUnavailable = true
            }
          }
          return {
            repositories,
            selected,
            permission,
            permissionUnavailable,
            welcomeHidden,
            inboxHasUnread,
          }
        },
      )
      if (!read) {
        response.status(401).json({ error: "Sign in to continue." })
        return
      }
      const {
        current,
        result: {
          repositories,
          selected,
          permission,
          permissionUnavailable,
          welcomeHidden,
          inboxHasUnread,
        },
      } = read
      const presentedRepositories = repositories.map(({ localPath, ...repository }) => ({
        ...repository,
        capabilities: {
          reviewPrototypes: authorizeRepositoryReview(current, { localPath }).canView,
          manageSharing: current.provider === "local" && Boolean(localPath) && manageSharing,
          ...(product.templates && canBrowseTemplates(current, Boolean(localPath))
            ? { browseTemplates: true, local: Boolean(localPath) }
            : {}),
          ...((product.findPrototypeManagement || product.findLocalPrototypeManagement) &&
          ((repository.id === selected?.id && canWriteRepository(permission)) ||
            (current.sessionProvider === "local" && current.role === "ADMINISTRATOR" && localPath))
            ? { managePrototypeListings: true }
            : {}),
          ...(product.analytics &&
          ((repository.id === selected?.id && permission === "admin") ||
            (product.analytics.localAdministration &&
              current.sessionProvider === "local" &&
              current.role === "ADMINISTRATOR" &&
              localPath))
            ? { manageAnalytics: true }
            : {}),
          ...(repository.id === selected?.id
            ? {
                administerRepository: permission === "admin",
                ...(permissionUnavailable ? { repositoryPermissionUnavailable: true } : {}),
              }
            : current.sessionProvider === "local" && current.role === "ADMINISTRATOR" && localPath
              ? { administerRepository: true }
              : {}),
        },
      }))
      response.json({
        viewer: {
          id: current.userId,
          login: current.login,
          name: current.name,
          provider: current.provider,
          avatarUrl: null,
        },
        repositories: presentedRepositories,
        ...(navigationOnly &&
        current.sessionProvider === "github" &&
        product.getRepositoryPermission
          ? { repositoryPermissionsAvailable: true }
          : {}),
        ...(product.reviewInbox ? { reviewInboxAvailable: true } : {}),
        ...(inboxHasUnread !== undefined ? { inboxHasUnread } : {}),
        ...(sharingSettingsAvailable ? { publicSharingSettingsAvailable: true } : {}),
        ...(welcomeHidden !== undefined ? { welcomeHidden } : {}),
        ...(ensembleAvailable ? { ensembleAvailable: true } : {}),
        capabilities: {
          createPrototypes: false,
          reviewPrototypes: false,
          manageSharing: false,
          administerHub: current.role === "ADMINISTRATOR",
        },
      })
    } catch (error) {
      next(error)
    }
  }
}
