import { CommandExecutionError } from "../../../installer/command/index.ts"
import { installationNames } from "../settings.ts"
import { needsPreviewRoot } from "../private-preview/settings/index.ts"
import { needsShareRoot } from "../public-share/settings/index.ts"
import type { AzureInstallation } from "../types.ts"

interface Requirement {
  scope: string
  role: string
  actions?: string[]
  dataActions?: string[]
}

interface Permission {
  actions?: string[]
  notActions?: string[]
  dataActions?: string[]
  notDataActions?: string[]
}

const blobData = [
  "Microsoft.Storage/storageAccounts/blobServices/containers/blobs/read",
  "Microsoft.Storage/storageAccounts/blobServices/containers/blobs/write",
]
const appManagement = [
  "Microsoft.App/containerApps/write",
  "Microsoft.App/jobs/write",
  "Microsoft.App/jobs/start/action",
  "Microsoft.Authorization/roleAssignments/write",
]
const appRole = "Owner, or Contributor plus Role Based Access Control Administrator,"

function matches(pattern: string, action: string): boolean {
  const expression = pattern
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\/]/g, "\\$&"))
    .join(".*")
  return new RegExp(`^${expression}$`, "i").test(action)
}

// Azure grants an action when any one role allows it and that same role does not exclude it.
function allowed(permissions: Permission[], action: string, data: boolean): boolean {
  return permissions.some((permission) => {
    const grant = (data ? permission.dataActions : permission.actions) ?? []
    const deny = (data ? permission.notDataActions : permission.notActions) ?? []
    return (
      grant.some((pattern) => matches(pattern, action)) &&
      !deny.some((pattern) => matches(pattern, action))
    )
  })
}

// Lists access the signed-in identity lacks for an existing installation, including grants through groups and parent scopes.
export async function findMissingAccess(
  context: Pick<AzureInstallation, "azure" | "config" | "imageBuild">,
): Promise<string[]> {
  const { azure, config } = context
  const names = installationNames(config)
  const group = (name: string) =>
    `/subscriptions/${config.azure.subscriptionId}/resourceGroups/${name}`
  // Terraform manages a reader's resource group whenever it exists, whatever the saved choice.
  // Turning a reader on for the first time creates the group, which needs rights on the subscription.
  const readerActions = appManagement.filter((action) => !action.includes("/jobs/"))
  async function readerGroup(name: string, turningOn: boolean): Promise<Requirement[]> {
    let exists: unknown
    try {
      exists = JSON.parse(await azure("group", "exists", "--name", name))
    } catch (error) {
      if (
        (error instanceof CommandExecutionError && error.aborted) ||
        (error instanceof DOMException && error.name === "AbortError")
      )
        throw error
    }
    // An unknown answer is checked like an existing group, so it can't hide missing access.
    if (exists !== false) return [{ scope: group(name), role: appRole, actions: readerActions }]
    return turningOn
      ? [
          {
            scope: `/subscriptions/${config.azure.subscriptionId}`,
            role: `${appRole.replace(/,$/, "")} on the subscription, to create resource group ${name},`,
            actions: ["Microsoft.Resources/subscriptions/resourceGroups/write", ...readerActions],
          },
        ]
      : []
  }
  const requirements: Requirement[] = [
    {
      // Setup reads provider registration and regional PostgreSQL capabilities at subscription scope.
      scope: `/subscriptions/${config.azure.subscriptionId}`,
      role: "Reader",
      actions: [
        "Microsoft.Resources/subscriptions/providers/read",
        "Microsoft.DBforPostgreSQL/locations/capabilities/read",
      ],
    },
    {
      scope: `${group(names.stateGroup)}/providers/Microsoft.Storage/storageAccounts/${names.stateAccount}`,
      role: "Storage Blob Data Contributor",
      dataActions: blobData,
    },
    {
      scope: group(names.stateGroup),
      role: "Contributor",
      actions: ["Microsoft.Storage/storageAccounts/blobServices/write"],
    },
    {
      // Terraform grants Hub and setup read access to individual secrets and the registry.
      scope: group(names.foundationGroup),
      role: appRole,
      actions: [
        "Microsoft.ContainerRegistry/registries/write",
        // Building the Hub image in the registry, when chosen; a build on this machine doesn't use them.
        ...(context.imageBuild !== "registry"
          ? []
          : [
              "Microsoft.ContainerRegistry/registries/scheduleRun/action",
              "Microsoft.ContainerRegistry/registries/listBuildSourceUploadUrl/action",
              "Microsoft.ContainerRegistry/registries/runs/read",
              "Microsoft.ContainerRegistry/registries/runs/listLogSasUrl/action",
            ]),
        "Microsoft.KeyVault/vaults/write",
        "Microsoft.Authorization/roleAssignments/write",
      ],
    },
    {
      scope: `${group(names.foundationGroup)}/providers/Microsoft.KeyVault/vaults/${names.vault}`,
      role: "Key Vault Secrets Officer",
      dataActions: [
        "Microsoft.KeyVault/vaults/secrets/getSecret/action",
        "Microsoft.KeyVault/vaults/secrets/setSecret/action",
        "Microsoft.KeyVault/vaults/secrets/readMetadata/action",
      ],
    },
    {
      scope: `${group(names.foundationGroup)}/providers/Microsoft.ContainerRegistry/registries/${names.registry}`,
      role: "AcrPush",
      actions: ["Microsoft.ContainerRegistry/registries/push/write"],
    },
    { scope: group(config.azure.resourceGroup), role: appRole, actions: appManagement },
    {
      scope: `${group(config.azure.resourceGroup)}/providers/Microsoft.Storage/storageAccounts/${config.name.replaceAll("-", "")}hub`,
      role: "Storage Blob Data Contributor",
      dataActions: blobData,
    },
    // The same rules the modules use to decide whether to run Terraform, which creates the group.
    ...(await readerGroup(
      `${config.name}-preview`,
      !!config.privatePreview && needsPreviewRoot(config.privatePreview, false),
    )),
    ...(await readerGroup(
      `${config.name}-share`,
      !!config.publicShare && needsShareRoot(config.publicShare, false),
    )),
  ]
  const missing: string[] = []
  for (const requirement of requirements) {
    let permissions: Permission[]
    try {
      const value: unknown = JSON.parse(
        await azure(
          "rest",
          "--method",
          "get",
          "--url",
          `${requirement.scope}/providers/Microsoft.Authorization/permissions?api-version=2022-04-01`,
        ),
      )
      const entries =
        typeof value === "object" && value !== null && "value" in value ? value.value : undefined
      if (!Array.isArray(entries)) throw new SyntaxError("permissions")
      permissions = entries as Permission[]
    } catch (error) {
      if (
        (error instanceof CommandExecutionError && error.aborted) ||
        (error instanceof DOMException && error.name === "AbortError")
      )
        throw error
      missing.push(
        `${requirement.role} on ${requirement.scope}: your access there could not be read.`,
      )
      continue
    }
    const absent = [
      ...(requirement.actions ?? []).filter((action) => !allowed(permissions, action, false)),
      ...(requirement.dataActions ?? []).filter((action) => !allowed(permissions, action, true)),
    ]
    if (absent.length)
      missing.push(`${requirement.role} on ${requirement.scope}: missing ${absent.join(", ")}.`)
  }
  return missing
}
