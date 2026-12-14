import type { PrototypePublishingPageData } from "@pages/prototype-publishing-page/types"
import type { WorkspaceResponse } from "@application/hub/contracts/types"
import type { ProductPrototypePublishing } from "@application/hub/product-contracts/types"

import { hubWorkspace } from "../hub-workspace"
import { publishedDate } from "./constants"

export function prototypePublishingData(
  workspace: WorkspaceResponse,
  response: ProductPrototypePublishing,
  search: URLSearchParams,
): PrototypePublishingPageData {
  const capabilities = workspace.capabilities
    ? {
        ...workspace.capabilities,
        administerHub: workspace.capabilities.administerHub && response.canAdminister,
      }
    : undefined
  const navigation = hubWorkspace({ ...workspace, capabilities }, search, "publishing")
  const common = {
    heading: "Prototype publishing",
    description:
      "Choose which repositories publish new prototype Builds to the private prototype service. Builds that are already published stay available.",
    auditLabel: "Security audit",
    auditPath: navigation.securityAuditPath ?? null,
    repositoriesLabel: "Repositories",
    repositoriesPath: "/repositories",
    signOutLabel: "Sign out",
    signOutPath: "/api/auth/session/sign-out",
    notice: null,
    alert: null,
  }
  if (!response.canAdminister) {
    return {
      ...common,
      state: "access-denied",
      authenticatedWorkspace: navigation,
      emptyLabel: "Only Hub administrators can view or change prototype publishing.",
    }
  }
  const administrationWorkspace = { ...navigation, selectedSection: "publishing" as const }
  if (!response.available) {
    return {
      ...common,
      administrationWorkspace,
      state: "unavailable",
      emptyHeading: "The private prototype service is not set up",
      emptyLabel:
        "This Hub does not publish Builds to the private prototype service. Turn on publishing when you install or update Hub, then choose repositories here.",
    }
  }
  return {
    ...common,
    administrationWorkspace,
    state: "ready",
    emptyHeading: "No connected repositories",
    emptyLabel:
      "Repositories appear here after the Hub's GitHub App is installed on them. New repositories start with publishing off.",
    listLabel: "Repositories",
    repositories: response.repositories.map((repository) => ({
      id: repository.id,
      nameWithOwner: repository.nameWithOwner,
      enabled: repository.enabled,
      switchLabel: `Publish Builds from ${repository.nameWithOwner}`,
      statusLabel: repository.lastPublishedAt
        ? `Last published Build created ${publishedDate.format(new Date(repository.lastPublishedAt))}`
        : "No published Builds yet",
    })),
  }
}
