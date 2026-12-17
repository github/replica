import type { ShareLinksIndexPageData } from "@pages/share-links-index-page/types"
import type { WorkspaceResponse } from "@application/hub/contracts/types"
import type { ProductSharingResponse } from "@application/hub/product-contracts/types"
import { minimumSharePasswordCharacters } from "@application/hub/product-contracts"
import type { SharePasswordFormData } from "@features/share-password-fields/types"

import { formatBuildTime } from "../format-build-time"
import { prototypeWorkspace } from "../prototype-workspace"
import { resourcePath } from "../resource-path"

const exportStatusLabels = {
  pending: "Preparing the public copy. The link works when it's ready.",
  ready: null,
  updating:
    "Updating the public link. Until Hub finishes, the link keeps its previous password setting.",
  failed: "This link couldn't be prepared. Delete it and create a new one.",
  revoking: "Revoked. Hub is still turning off the public copy and will keep retrying.",
}

const publicLinkWarning = {
  title:
    "Public sharing makes this prototype accessible to anyone with the link and password, including people outside your company.",
  description:
    "Make sure it complies with your company's guidance and data policies before sharing it externally.",
}

function passwordFields(required: boolean, hint: string): SharePasswordFormData {
  return {
    labels: {
      label: "Password",
      hint,
      copy: "Copy password",
      copied: "Password copied",
      copyError: "Copy failed",
      regenerate: "Generate a new password",
      show: "Show password",
      hide: "Hide password",
    },
    required,
    minLength: minimumSharePasswordCharacters,
    ...(required ? {} : { blankNote: "Without a password, anyone with the link can open it." }),
  }
}

function exportLinkState(
  status: keyof typeof exportStatusLabels | null,
  hasPassword: boolean,
  passwordPath: string,
  hasUrl: boolean,
  passwordRequired: boolean,
) {
  const settled = status === "ready" || status === "pending"
  // The reader refuses a link without a password while passwords are required.
  const needsPassword = hasUrl && settled && passwordRequired && !hasPassword
  // Without a public origin, this Hub has turned exports off and cannot give out the link.
  const statusLabel = !hasUrl
    ? "Public share exports are turned off for this Hub."
    : needsPassword
      ? "Needs a password. This link doesn't open until you add one."
      : status
        ? exportStatusLabels[status]
        : null
  const live = hasUrl && (status === "ready" || status === "updating") && !needsPassword
  return {
    ...(statusLabel ? { statusLabel } : {}),
    ...(live ? {} : { unavailable: true }),
    canDelete: status !== "revoking",
    publicExport: true,
    copyHint: "Share this link, not the address shown after opening it.",
    ...(hasUrl && settled ? { password: { hasPassword, path: passwordPath } } : {}),
    // While an update is unconfirmed, the live link may still use its previous password setting.
    protectedLabel:
      settled && hasPassword
        ? "Password protected"
        : settled && !passwordRequired
          ? "No password"
          : undefined,
  }
}

export function productShareLinksData(
  workspace: WorkspaceResponse,
  response: ProductSharingResponse & {
    /** Set when only the internal link could load: sharing is off or the viewer can't manage it. */
    publicLinksUnavailable?: "disabled" | "forbidden" | "unavailable"
  },
  search: URLSearchParams,
  origin: string,
): ShareLinksIndexPageData {
  const { resource } = response
  const { repository, prototype, selectedBuild } = resource
  const base = `/repositories/${repository.id}/prototypes/${prototype.id}`
  const exports = response.backend === "export"
  const passwordRequired = response.passwordRequired !== false
  // Export links copy stored Build files, so they do not need the legacy preview address.
  function hasPreview(build: { state: string; previewUrl?: string | null }) {
    return build.state === "successful" && (exports || Boolean(build.previewUrl))
  }
  const selected = selectedBuild && hasPreview(selectedBuild) ? selectedBuild : null
  const shareableBuilds =
    response.shareableBuilds ??
    (selected && response.selectedBuildShareable !== false ? [selected.number] : [])
  const hasSuccessfulBuild =
    selectedBuild?.state === "successful" ||
    prototype.builds.some((build) => build.state === "successful")
  const now = Date.now()
  const active = response.links.filter(
    (link) =>
      response.enabled &&
      ((!link.revokedAt && Date.parse(link.expiresAt) > now) || link.exportStatus === "revoking"),
  )
  return {
    ...prototypeWorkspace({
      workspace,
      ...resource,
      selectedBuild: selected,
      search,
      surface: "build",
    }),
    buildOptions: prototype.builds.filter(hasPreview).map((build) => ({
      number: build.number,
      label: `v${build.number}`,
      path: resourcePath(`${base}/share-links`, { build: build.number }),
      state: build.state,
      stateLabel: "Successful",
    })),
    closePath: resourcePath(base, { build: selected?.number ?? null }),
    closeLabel: "Return to prototype",
    alert: null,
    notice: null,
    copyErrorLabel: "Copy failed",
    copiedLabel: "Copied",
    copyLabel: "Copy link",
    deleteLabel: "Delete link",
    cancelLabel: "Cancel",
    openLabel: "Open",
    description: "Share a published Build.",
    internalHeading: "Internal link",
    internalDescription:
      "Viewers need access to the Hub and the prototyping repository to view and comment.",
    internalCopyLabel: "Copy internal prototype link",
    internalOpenLabel: "Open internal prototype link",
    internalUnavailableLabel: "Internal prototype link unavailable.",
    // Without a Build number, Hub opens the latest successful Build, even one without public links.
    internalPath: prototype.builds.some((build) => build.state === "successful") ? base : undefined,
    controlSettingsIdentity: `${repository.id}:${prototype.id}`,
    controlSettingsCopy: {
      label: "Include current option settings",
      description:
        "Adds your current Options panel values to new links. Existing links stay unchanged.",
    },
    fullScreenPreviewLabel: "Full screen preview",
    externalHeading: "External links",
    ...(exports ? { publicLinkWarning } : {}),
    externalDescription:
      "Anyone with a link can view the build without signing in. Local and uncommitted changes are not included.",
    emptyHeading: "No active share links",
    emptyLabel: "Create a link when someone needs signed-out access.",
    form: {
      buildNumbers: shareableBuilds,
      createPath: `${base}/share-links`,
      expirationLabel: "Expires after",
      expirationOptions: [
        ...response.expirationOptions.map((value) => ({
          value,
          label: {
            one_day: "1 day",
            seven_days: "7 days",
            thirty_days: "30 days",
          }[value],
        })),
      ],
      labelLabel: "Label",
      labelMaximumBytes: 100,
      labelPlaceholder: "Usability review",
      submitLabel: "Create share link",
      ...(exports
        ? {
            password: passwordFields(
              passwordRequired,
              passwordRequired
                ? `Generated for you. Copy it now and send it separately from the link; Hub can't show it again. Use at least ${minimumSharePasswordCharacters} characters.`
                : `Generated for you. Copy it now and send it separately from the link; Hub can't show it again. Use at least ${minimumSharePasswordCharacters} characters, or clear it for a link without a password.`,
            ),
          }
        : {}),
    },
    ...(exports
      ? {
          passwordLabels: {
            change: "Change password",
            add: "Add password",
            save: "Save password",
            remove: "Remove password",
            removeNote: "Removing the password lets anyone with the link open it.",
            fields: passwordFields(
              passwordRequired,
              "Generated for you. Copy it now; Hub can't show it again. Saving it signs out viewers who used the old password.",
            ),
          },
        }
      : {}),
    ...(hasSuccessfulBuild && !shareableBuilds.length
      ? {
          unshareableHeading: "This Build can't be shared publicly",
          unshareableLabel: exports
            ? "Publish a Build that Hub can open in its private preview before sharing."
            : "Publish a successful Build with a preview before creating an external link.",
        }
      : {}),
    heading: "Share prototype",
    noBuildHeading: "No successful Build",
    noBuildLabel: "A successful Build is required before creating a share link.",
    pageTitle: `${prototype.name} share links`,
    shareLinksLabel: "Share links",
    shareLinksPath: resourcePath(`${base}/share-links`, {
      build: selected?.number ?? null,
    }),
    managementBuildNumber: selected?.number,
    publicSharingEnabled: response.enabled,
    disabledLabel:
      response.publicLinksUnavailable === "forbidden"
        ? "Public share links can be viewed and created only by people with write access to this repository who signed in with GitHub."
        : response.publicLinksUnavailable === "unavailable"
          ? "Public share links aren't available for this prototype on this Hub."
          : "Public sharing is disabled for this Hub. No public links can be created or opened. A Hub administrator must explicitly enable sharing; previously revoked links never return.",
    canManage: response.canManage,
    openInNewTab: false,
    readOnlyLabel: response.publicLinksUnavailable
      ? undefined
      : "You can view share links, but you do not have permission to create or delete them.",
    shareLinks: active.map((link) => ({
      id: link.id,
      label: link.label,
      ...(link.exportStatus !== undefined
        ? exportLinkState(
            link.exportStatus ?? null,
            link.hasPassword === true,
            `${base}/share-links/${link.shareId}`,
            Boolean(link.url),
            passwordRequired,
          )
        : {}),
      buildLabel: `Build ${link.buildNumber}`,
      createdAt: link.createdAt,
      createdLabel: `Created by @${link.createdBy} on ${formatBuildTime(link.createdAt)}`,
      expiresAt: link.expiresAt,
      expiresLabel: `Expires ${formatBuildTime(link.expiresAt)}`,
      url: link.url ?? new URL(`/shared/${link.shareId}`, origin).href,
      deletePath: `${base}/share-links/${link.shareId}`,
      deletePrompt: `Delete “${link.label}”?`,
    })),
    inactiveShareLinks: response.enabled
      ? response.links
          .filter((link) => !active.some((entry) => entry.id === link.id))
          .map((link) => ({
            id: link.id,
            label: link.label,
            stateLabel: link.revokedAt ? "Revoked" : "Expired",
            url: link.url ?? new URL(`/shared/${link.shareId}`, origin).href,
          }))
      : [],
  }
}
